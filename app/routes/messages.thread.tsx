import { useEffect, useRef, useState, type FormEvent } from "react";
import { data, Form, redirect, useFetcher, useRevalidator } from "react-router";
import type { Route } from "./+types/messages.thread";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { getThread, messageErrorText, uploadMessagePhoto } from "../modules/messaging/messages.server";
import { MAX_ORIGINAL_BYTES, resizeImage } from "../lib/image-resize";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.thread.otherName ?? "Conversation"} — Messages — Merkeb` }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/messages/${params.id}`, { headers });
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });

  const thread = await getThread(supabase, params.id, user.id);
  if (!thread) throw new Response("Not found", { status: 404, headers });
  if (thread.unread) await supabase.rpc("mark_conversation_read", { target_conversation: params.id });

  // Optional context for the next message: "About: <listing>" / "Order MK-…"
  const url = new URL(request.url);
  const listingId = url.searchParams.get("listing");
  const orderId = url.searchParams.get("order");
  const [listing, order] = await Promise.all([
    listingId && UUID.test(listingId)
      ? supabase.from("listings").select("id, title").eq("id", listingId).maybeSingle().then((r) => r.data)
      : null,
    orderId && UUID.test(orderId)
      ? supabase.from("seller_orders").select("id, order_number").eq("id", orderId).maybeSingle().then((r) => r.data)
      : null,
  ]);

  return data(
    {
      headerUser: headerUser ? { ...headerUser, unreadMessages: Math.max(0, headerUser.unreadMessages - (thread.unread ? 1 : 0)) } : null,
      thread,
      about: {
        listing: listing ? { id: listing.id as string, title: listing.title as string } : null,
        order: order ? { id: order.id as string, number: order.order_number as string } : null,
      },
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "send") {
    const listing = String(form.get("listingId") ?? "");
    const order = String(form.get("orderId") ?? "");
    if (!UUID.test(params.id)) return data({ ok: false, sent: false, message: "Conversation not found." }, { status: 404, headers });
    // Optional photo: upload it into this conversation's private folder first
    let attachment: string | null = null;
    const photo = form.get("photo");
    if (photo && typeof photo === "object" && "arrayBuffer" in photo && photo.size > 0) {
      const uploaded = await uploadMessagePhoto(supabase, params.id, photo as File);
      if (uploaded.error) return data({ ok: false, sent: false, message: uploaded.error }, { headers });
      attachment = uploaded.path ?? null;
    }
    const { error } = await supabase.rpc("send_message", {
      target_conversation: params.id,
      message_text: String(form.get("body") ?? "").trim().slice(0, 2000),
      about_listing: UUID.test(listing) ? listing : null,
      about_order: UUID.test(order) ? order : null,
      attachment,
    });
    return data({ ok: !error, sent: !error, message: error ? messageErrorText(error.message) : "" }, { headers });
  }
  if (intent === "block" || intent === "unblock") {
    const { error } = await supabase.rpc("set_conversation_blocked", { target_conversation: params.id, should_block: intent === "block" });
    return data({ ok: !error, sent: false, message: error ? "Only the person who blocked can unblock." : intent === "block" ? "Conversation blocked." : "Conversation unblocked." }, { headers });
  }
  if (intent === "report") {
    const { error } = await supabase.rpc("report_conversation", {
      target_conversation: params.id,
      report_reason_text: String(form.get("reason") ?? ""),
      report_details: String(form.get("details") ?? "").slice(0, 1000) || null,
      target_message: null,
    });
    return data({ ok: !error, sent: false, message: error ? messageErrorText(error.message) : "Thank you. Merkeb's team will review this report." }, { headers });
  }
  return data({ ok: false, sent: false, message: "Unknown action." }, { status: 400, headers });
}

// Close the "Options" menu once an action inside it is submitted
function closeMenu(e: FormEvent<HTMLFormElement>) {
  e.currentTarget.closest("details")?.removeAttribute("open");
}

function time(iso: string) {
  return new Date(iso).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function Thread({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, thread, about } = loaderData;
  const sender = useFetcher<{ ok: boolean; sent: boolean; message: string }>();
  const formRef = useRef<HTMLFormElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const revalidator = useRevalidator();
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; preview: string } | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [preparing, setPreparing] = useState(false);

  function clearPhoto() {
    if (photo) URL.revokeObjectURL(photo.preview);
    setPhoto(null);
    if (photoInputRef.current) photoInputRef.current.value = "";
  }

  // Shrink the chosen photo in the browser (saves mobile data)
  async function choosePhoto(file: File | undefined) {
    setPhotoError("");
    if (!file) return;
    if (file.size > MAX_ORIGINAL_BYTES) {
      setPhotoError("This photo is too large (over 25 MB).");
      return;
    }
    setPreparing(true);
    try {
      const { blob } = await resizeImage(file, 1280, 0.8);
      clearPhoto();
      setPhoto({ blob, preview: URL.createObjectURL(blob) });
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "This photo can't be used.");
    } finally {
      setPreparing(false);
    }
  }

  // Send text and/or photo
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.delete("photoPicker");
    const text = String(fd.get("body") ?? "").trim();
    if (!text && !photo) return;
    if (photo) {
      const ext = photo.blob.type === "image/webp" ? "webp" : "jpg";
      fd.append("photo", photo.blob, `photo.${ext}`);
      sender.submit(fd, { method: "post", encType: "multipart/form-data" });
    } else {
      sender.submit(fd, { method: "post" });
    }
  }

  // Clear the box after a message is sent
  useEffect(() => {
    if (sender.state === "idle" && sender.data?.sent) {
      formRef.current?.reset();
      clearPhoto();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sender.state, sender.data]);

  // Keep the newest message in view
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [thread.messages.length]);

  // Check for new messages every 15 seconds while the page is open
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && revalidator.state === "idle" && sender.state === "idle") revalidator.revalidate();
    }, 15000);
    return () => clearInterval(timer);
  }, [revalidator, sender.state]);

  const status = actionData?.message ?? (sender.data && !sender.data.ok ? sender.data.message : "");

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-6">
        <a href={thread.role === "seller" ? "/messages?tab=selling" : "/messages"} className="text-sm font-semibold text-brand-700">← Messages</a>

        <header className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={`flex h-11 w-11 items-center justify-center rounded-full font-bold ${thread.role === "buyer" ? "bg-gold-400 text-ink" : "bg-brand-700 text-gold-300"}`}>
              {thread.otherInitials}
            </span>
            <div>
              <h1 className="text-xl font-bold text-ink">{thread.otherName}</h1>
              {thread.role === "buyer" && thread.storeSlug && (
                <a href={`/store/${thread.storeSlug}`} className="text-sm text-brand-700">Visit store</a>
              )}
              {thread.role === "seller" && <p className="text-sm text-slate-500">Buyer</p>}
            </div>
          </div>
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-full border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700">⋯ Options</summary>
            <div className="absolute right-0 z-10 mt-2 w-72 space-y-3 rounded-2xl border border-brand-100 bg-white p-4 shadow-lg">
              <Form method="post" onSubmit={closeMenu}>
                {thread.blockedBy === null ? (
                  <button name="intent" value="block" className="w-full rounded-xl px-3 py-2 text-left text-sm font-semibold text-red-700 hover:bg-red-50">🚫 Block this conversation</button>
                ) : thread.iBlocked ? (
                  <button name="intent" value="unblock" className="w-full rounded-xl px-3 py-2 text-left text-sm font-semibold text-brand-700 hover:bg-brand-50">Unblock</button>
                ) : null}
              </Form>
              <Form method="post" onSubmit={closeMenu} className="space-y-2 border-t border-brand-50 pt-3">
                <p className="text-sm font-semibold text-ink">🚩 Report</p>
                <select name="reason" required defaultValue="" className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm">
                  <option value="" disabled>Choose a reason…</option>
                  <option value="scam">Scam or asking to pay outside Merkeb</option>
                  <option value="spam">Spam</option>
                  <option value="abuse">Abusive or threatening</option>
                  <option value="prohibited_item">Prohibited item</option>
                  <option value="other">Other</option>
                </select>
                <textarea name="details" rows={2} maxLength={1000} placeholder="What happened? (optional)" className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm" />
                <button name="intent" value="report" className="w-full rounded-full bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-700">Send report</button>
              </Form>
            </div>
          </details>
        </header>

        <p className="mt-4 rounded-xl bg-gold-50 p-3 text-xs text-gold-900">
          🛡️ <strong>Stay safe:</strong> pay only through Merkeb checkout. Never send money or share codes (OTP) outside Merkeb. Report anyone who asks you to.
        </p>

        {status && (
          <p role="status" className={`mt-3 rounded-xl p-3 text-sm ${actionData?.ok || sender.data?.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
            {status}
          </p>
        )}

        {/* Messages */}
        <section aria-label="Conversation" className="mt-4 flex-1 space-y-3 overflow-y-auto rounded-2xl bg-white p-4 ring-1 ring-brand-100" style={{ maxHeight: "60vh" }}>
          {thread.messages.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Say hello 👋 Ask about availability, delivery or details.</p>}
          {thread.messages.map((m) => (
            <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${m.mine ? "rounded-br-sm bg-brand-700 text-white" : "rounded-bl-sm bg-cream text-ink"}`}>
                {(m.listing || m.orderNumber) && (
                  <p className={`mb-1 text-xs font-semibold ${m.mine ? "text-gold-300" : "text-brand-700"}`}>
                    {m.listing ? `About: ${m.listing.title}` : `Order ${m.orderNumber}`}
                  </p>
                )}
                {m.photoUrl && (
                  <a href={m.photoUrl} target="_blank" rel="noopener noreferrer" className="mb-1 block">
                    <img src={m.photoUrl} alt="Photo sent in chat" loading="lazy" className="max-h-64 rounded-xl object-cover" />
                  </a>
                )}
                {m.body && <p className="whitespace-pre-line break-words">{m.body}</p>}
                <p className={`mt-1 text-[11px] ${m.mine ? "text-brand-200" : "text-slate-500"}`}>{time(m.created_at)}</p>
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </section>

        {/* Write */}
        {thread.blockedBy ? (
          <p className="mt-4 rounded-xl bg-slate-100 p-4 text-center text-sm text-slate-700">
            🚫{" "}
            {thread.blockedBy === "staff"
              ? "Merkeb closed this conversation after a safety review."
              : thread.iBlocked
                ? "You blocked this conversation."
                : "This conversation was blocked by the other person."}{" "}
            No new messages can be sent.
          </p>
        ) : (
          <sender.Form ref={formRef} method="post" onSubmit={send} className="mt-4 rounded-2xl border border-brand-100 bg-white p-3">
            <input type="hidden" name="intent" value="send" />
            {about.listing && <input type="hidden" name="listingId" value={about.listing.id} />}
            {about.order && <input type="hidden" name="orderId" value={about.order.id} />}
            {(about.listing || about.order) && (
              <p className="mb-2 inline-block rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-800">
                {about.listing ? `About: ${about.listing.title}` : `Order ${about.order?.number}`}
              </p>
            )}
            {photo && (
              <div className="mb-2 flex items-center gap-3">
                <img src={photo.preview} alt="Photo to send" className="h-20 w-20 rounded-xl object-cover ring-1 ring-brand-100" />
                <button type="button" onClick={clearPhoto} className="text-sm font-semibold text-red-700">✕ Remove photo</button>
              </div>
            )}
            {photoError && <p role="alert" className="mb-2 text-sm text-red-700">{photoError}</p>}
            <div className="flex items-end gap-2">
              <input
                ref={photoInputRef}
                id="photoPicker"
                name="photoPicker"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => choosePhoto(e.currentTarget.files?.[0])}
              />
              <label
                htmlFor="photoPicker"
                title="Add a photo"
                aria-label="Add a photo"
                className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-brand-200 text-lg hover:bg-brand-50"
              >
                {preparing ? "⏳" : "📷"}
              </label>
              <label htmlFor="body" className="sr-only">Message</label>
              <textarea
                id="body"
                name="body"
                rows={2}
                maxLength={2000}
                required={!photo}
                placeholder={photo ? "Add a caption (optional)…" : "Write a message…"}
                className="flex-1 resize-none rounded-xl border border-brand-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <button disabled={sender.state !== "idle" || preparing} className="rounded-full bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
                {sender.state !== "idle" ? "Sending…" : "Send"}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Enter to send · Shift + Enter for a new line · 📷 to add a photo</p>
          </sender.Form>
        )}
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Conversation not found</h1>
      <a href="/messages" className="mt-6 font-semibold text-brand-700">← Messages</a>
    </div>
  );
}
