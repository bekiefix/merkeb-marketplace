// Your public profile (photo, cover, bio) and, for sellers, the store logo and cover.
import { useRef, useState } from "react";
import { data, useNavigation, useSubmit } from "react-router";
import type { Route } from "./+types/account.profile";
import { SiteHeader } from "../components/SiteHeader";
import { PhotoCropper } from "../components/PhotoCropper";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { profileImageUrl, removeProfileFiles, uploadProfilePhoto } from "../modules/profiles/photos.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Profile & store photos — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user } = await requireUser(request);
  const { headerUser, supabase, headers } = await getHeaderUser(request);
  const [{ data: pp }, { data: store }] = await Promise.all([
    supabase.from("public_profiles").select("display_name, bio, avatar_path, cover_path").eq("user_id", user.id).maybeSingle(),
    supabase.from("stores").select("name, slug, logo_path, cover_path").eq("owner_id", user.id).eq("status", "active").maybeSingle(),
  ]);
  return data(
    {
      headerUser, userId: user.id,
      name: (pp?.display_name as string | undefined) ?? headerUser?.displayName ?? "",
      bio: (pp?.bio as string | null) ?? "",
      avatarUrl: profileImageUrl(pp?.avatar_path as string | null),
      coverUrl: profileImageUrl(pp?.cover_path as string | null),
      store: store ? { name: store.name as string, slug: store.slug as string, logoUrl: profileImageUrl(store.logo_path as string | null), coverUrl: profileImageUrl(store.cover_path as string | null) } : null,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await requireUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const fail = (message: string) => data({ ok: false, message }, { status: 400, headers });

  if (intent === "profile") {
    const { data: cur } = await supabase.from("public_profiles").select("avatar_path, cover_path").eq("user_id", user.id).maybeSingle();
    const avatar = await uploadProfilePhoto(supabase, user.id, form.get("avatar"), "avatar");
    const cover = await uploadProfilePhoto(supabase, user.id, form.get("cover"), "cover");
    if (avatar.error || cover.error) { await removeProfileFiles(supabase, [avatar.path, cover.path]); return fail(avatar.error ?? cover.error ?? ""); }
    const { data: unused, error } = await supabase.rpc("update_public_profile", {
      new_bio: String(form.get("bio") ?? "").slice(0, 300),
      new_avatar_path: form.get("removeAvatar") === "1" ? null : avatar.path ?? (cur?.avatar_path as string | null) ?? null,
      new_cover_path: form.get("removeCover") === "1" ? null : cover.path ?? (cur?.cover_path as string | null) ?? null,
    });
    if (error) {
      await removeProfileFiles(supabase, [avatar.path, cover.path]);
      return fail(error.message.includes("SUSPENDED") ? "Your account is suspended, so you can't change your profile." : "Couldn't save. Please try again.");
    }
    await removeProfileFiles(supabase, (unused as string[] | null) ?? []); // pictures you replaced
    return data({ ok: true, message: "Profile saved." }, { headers });
  }

  if (intent === "store") {
    const { data: st } = await supabase.from("stores").select("logo_path, cover_path").eq("owner_id", user.id).eq("status", "active").maybeSingle();
    if (!st) return fail("You don't have an active store.");
    const logo = await uploadProfilePhoto(supabase, user.id, form.get("logo"), "store");
    const cover = await uploadProfilePhoto(supabase, user.id, form.get("storeCover"), "store");
    if (logo.error || cover.error) { await removeProfileFiles(supabase, [logo.path, cover.path]); return fail(logo.error ?? cover.error ?? ""); }
    const { data: unused, error } = await supabase.rpc("update_store_images", {
      new_logo_path: form.get("removeLogo") === "1" ? null : logo.path ?? (st.logo_path as string | null),
      new_cover_path: form.get("removeStoreCover") === "1" ? null : cover.path ?? (st.cover_path as string | null),
    });
    if (error) { await removeProfileFiles(supabase, [logo.path, cover.path]); return fail("Couldn't save. Please try again."); }
    await removeProfileFiles(supabase, (unused as string[] | null) ?? []);
    return data({ ok: true, message: "Store pictures saved." }, { headers });
  }
  return fail("Unknown action.");
}

type Pending = Record<string, Blob | null>;

function PhotoForm({ intent, children, fields, busy, submitLabel }: {
  intent: string; fields: Pending; busy: boolean; submitLabel: string; children: React.ReactNode;
}) {
  const submit = useSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} className="space-y-5 rounded-2xl border border-brand-100 bg-white p-6"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("intent", intent);
        for (const [name, blob] of Object.entries(fields)) {
          if (blob) fd.set(name, new File([blob], `${name}.${blob.type === "image/webp" ? "webp" : "jpg"}`, { type: blob.type }));
        }
        submit(fd, { method: "post", encType: "multipart/form-data" });
      }}>
      {children}
      <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">{busy ? "Saving…" : submitLabel}</button>
    </form>
  );
}

export default function AccountProfile({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, userId, name, bio, avatarUrl, coverUrl, store } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [mine, setMine] = useState<Pending>({ avatar: null, cover: null });
  const [shop, setShop] = useState<Pending>({ logo: null, storeCover: null });
  const [remove, setRemove] = useState<Record<string, boolean>>({});
  const flag = (k: string) => (v: boolean) => setRemove((r) => ({ ...r, [k]: v }));

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-10">
        <div>
          <a href="/account" className="text-sm font-semibold text-brand-700">← Account</a>
          <h1 className="mt-2 text-3xl font-bold text-ink">Profile & store photos</h1>
          <p className="text-sm text-slate-600">
            People see your name, photo, cover and “about” text. Your email and phone are never shown.{" "}
            <a href={`/u/${userId}`} className="font-semibold text-brand-700 underline">View my public profile</a>
          </p>
        </div>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        <PhotoForm intent="profile" fields={mine} busy={busy} submitLabel="Save profile">
          <h2 className="text-xl font-bold text-ink">👤 {name}</h2>
          {remove.avatar && <input type="hidden" name="removeAvatar" value="1" />}
          {remove.cover && <input type="hidden" name="removeCover" value="1" />}
          <PhotoCropper label="Profile photo" shape="round" currentUrl={avatarUrl} removable onChange={(b) => setMine((m) => ({ ...m, avatar: b }))} onRemove={flag("avatar")} />
          <PhotoCropper label="Cover picture (wide)" shape="wide" currentUrl={coverUrl} removable onChange={(b) => setMine((m) => ({ ...m, cover: b }))} onRemove={flag("cover")} />
          <div>
            <label htmlFor="bio" className="text-sm font-semibold text-ink">About you</label>
            <textarea id="bio" name="bio" defaultValue={bio} maxLength={300} rows={3} placeholder="A short line about you (up to 300 characters)"
              className="mt-1 w-full rounded-xl border border-brand-200 p-3 text-sm" />
          </div>
        </PhotoForm>

        {store && (
          <PhotoForm intent="store" fields={shop} busy={busy} submitLabel="Save store pictures">
            <h2 className="text-xl font-bold text-ink">🏪 {store.name}</h2>
            {remove.logo && <input type="hidden" name="removeLogo" value="1" />}
            {remove.storeCover && <input type="hidden" name="removeStoreCover" value="1" />}
            <PhotoCropper label="Store logo (square)" shape="square" currentUrl={store.logoUrl} removable onChange={(b) => setShop((m) => ({ ...m, logo: b }))} onRemove={flag("logo")} />
            <PhotoCropper label="Store cover (wide)" shape="wide" currentUrl={store.coverUrl} removable onChange={(b) => setShop((m) => ({ ...m, storeCover: b }))} onRemove={flag("storeCover")} />
            <a href={`/store/${store.slug}`} className="inline-block text-sm font-semibold text-brand-700 underline">View my store</a>
          </PhotoForm>
        )}
      </main>
    </div>
  );
}
