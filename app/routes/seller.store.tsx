import { data, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.store";
import { pingIndexNow } from "../modules/seo/seo.server";
import { SiteHeader } from "../components/SiteHeader";
import { StoreForm } from "../components/StoreForm";
import { requireUser } from "../modules/auth/session.server";
import { getMyStore } from "../modules/catalog/stores.server";
import { readStoreForm, storeErrorMessage, type StoreFormErrors } from "../modules/catalog/store-form";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Your store — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const [{ data: profile }, store] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    getMyStore(supabase, user.id),
  ]);
  return data(
    { displayName: profile?.display_name ?? user.email ?? "Seller", store },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const existing = await getMyStore(supabase, user.id);
  const form = await request.formData();
  const { values, errors } = readStoreForm(form, { creating: !existing });

  if (Object.keys(errors).length) {
    return data({ errors }, { status: 400, headers });
  }

  if (existing) {
    // Edit: slug, owner and status can't be changed (the database enforces this too).
    const { error } = await supabase
      .from("stores")
      .update({ name: values.name, tagline: values.tagline, city: values.city, description: values.description })
      .eq("id", existing.id);
    if (error) return data({ errors: storeErrorMessage(error.message) }, { status: 400, headers });
    await pingIndexNow(request, [`/store/${existing.slug}`]); // tell search engines
    throw redirect("/seller", { headers });
  }

  // Create
  const { error } = await supabase.from("stores").insert({ owner_id: user.id, ...values });
  if (error) return data({ errors: storeErrorMessage(error.message) }, { status: 400, headers });

  // Opening a store switches the account into seller mode.
  await supabase.from("profiles").update({ active_mode: "seller" }).eq("id", user.id);
  throw redirect("/seller?created=1", { headers });
}

export default function SellerStore({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, store } = loaderData;
  const navigation = useNavigation();
  const errors: StoreFormErrors = actionData?.errors ?? {};

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
        <a href="/seller" className="text-sm font-semibold text-brand-700">
          ← Seller dashboard
        </a>
        <h1 className="mt-4 text-3xl font-bold text-ink">{store ? "Edit your store" : "Open your store"}</h1>
        <p className="mt-1 text-slate-600">
          {store ? "Update how your store appears to buyers." : "It takes one minute and it's free."}
        </p>
        <div className="mt-8 rounded-2xl border border-brand-100 bg-white p-6 sm:p-8">
          <StoreForm
            mode={store ? "edit" : "create"}
            defaults={store ?? undefined}
            errors={errors}
            busy={navigation.state === "submitting"}
          />
        </div>
      </main>
    </div>
  );
}
