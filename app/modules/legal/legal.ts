// Privacy policy, Terms of service and Account deletion — the text of the pages
// /privacy, /terms and /account-deletion. Safe for the browser.
//
// Google Play needs a privacy policy and a web page where people can ask to
// delete their account. The text below describes what the code really does
// (checked December 2026). Change it here when a feature changes.
//
// ⚠️ Before the public launch, fill in LEGAL_OWNER below and have the text
// checked by someone who knows Ethiopian law. It is written in English; the
// other languages show a short note saying so (see legal.english_only).

/** Who runs Marzeneb. `null` = not filled in yet: the pages then point to the support form instead. */
export const LEGAL_OWNER: {
  name: string | null; // business or owner name, e.g. "Marzeneb Trading PLC"
  email: string | null; // public contact email for privacy questions
  city: string | null; // e.g. "Addis Ababa, Ethiopia"
} = { name: "Marzeneb Marketplace", email: "lematapps@gmail.com", city: "Addis Ababa, Ethiopia" };

/** Date the text below last changed (shown on the pages). */
export const LEGAL_UPDATED = "2026-12-11";

/** How long staff take to finish an account deletion request. */
export const DELETION_DAYS = 30;

export type LegalSection = { heading: string; paragraphs: string[]; bullets?: string[] };

const contact = () =>
  LEGAL_OWNER.email
    ? `by email at ${LEGAL_OWNER.email}, or through the Contact support form in the Help Center`
    : "through the Contact support form in the Help Center (/help/contact)";

const operator = () =>
  LEGAL_OWNER.name ? `${LEGAL_OWNER.name}${LEGAL_OWNER.city ? `, ${LEGAL_OWNER.city}` : ""}` : "the Marzeneb team";

export function privacySections(): LegalSection[] {
  return [
    {
      heading: "Who we are",
      paragraphs: [
        `Marzeneb Marketplace (the website and the Marzeneb Android app) is run by ${operator()}. This policy explains what personal information we collect, why, who we share it with, and the choices you have. You can contact us ${contact()}.`,
      ],
    },
    {
      heading: "What we collect",
      paragraphs: ["We only collect what we need to run the marketplace:"],
      bullets: [
        "Account details: your email address, name, password (stored encrypted by our login provider, never readable by staff), phone number if you add it, preferred language and profile photo.",
        "If you sign in with Google or Facebook: your name, email address and profile picture from that account. We never see your Google or Facebook password.",
        "Selling: your store details, listings, photos, videos links and the payment accounts you add for receiving money.",
        "Buying: your orders, cart, wishlist, reviews, disputes and the delivery address and map location you give for delivery.",
        "Messages and support: messages you send to buyers, sellers, couriers and support staff, and any files you attach.",
        "Couriers: the information you give when you apply, and delivery locations needed to deliver an order.",
        "Usage: which pages are visited, the type of device, and the country. We do not use advertising cookies, and page-visit statistics use a daily anonymous code instead of your IP address.",
      ],
    },
    {
      heading: "Payments",
      paragraphs: [
        "Online payments are handled by payment providers such as Chapa (telebirr, CBE Birr, M-PESA, bank cards), Stripe and PayPal. You enter your payment details on their pages. Marzeneb never receives or stores your card number, security code or mobile-money PIN. We only keep the payment reference, amount and result that the provider confirms to us.",
      ],
    },
    {
      heading: "Why we use your information",
      paragraphs: [],
      bullets: [
        "To create and protect your account and let you buy and sell.",
        "To process orders, payments, deliveries, refunds and disputes.",
        "To let buyers, sellers and couriers talk to each other and to support staff.",
        "To show you relevant listings, videos and notifications about your orders, messages and promotions.",
        "To keep the marketplace safe: detect fraud and spam, review reports, and enforce our Terms.",
        "To understand how the site is used so we can improve it.",
        "To meet legal, tax and accounting duties.",
      ],
    },
    {
      heading: "Who can see your information",
      paragraphs: [
        "Other users see only what is needed: your public name, photo, store, listings and reviews. A seller sees the name, phone number and delivery address of a buyer only for that buyer's orders, and a courier sees what is needed to deliver an order. Marzeneb staff can see account information when they need it for support, safety or legal reasons, and important staff actions are recorded in an audit log.",
        "We use trusted service providers to run Marzeneb: Supabase (database, login and file storage), Cloudflare (hosting and security), Google and Facebook (if you choose to sign in with them), the payment providers listed above, YouTube, TikTok, Facebook and Snapchat (for videos that sellers link), and Anthropic (the optional shopping assistant receives the questions you type to it). They may store data outside Ethiopia. We do not sell your personal information.",
        "We may share information if the law requires it, or to protect the safety of users or the public.",
      ],
    },
    {
      heading: "How long we keep it",
      paragraphs: [
        "We keep your information while your account is open. When you delete your account, we remove or anonymise your personal information within " +
          `${DELETION_DAYS} days. We keep records of completed orders and payments for as long as tax and accounting law requires, without your profile details, and we may keep information linked to an open dispute, fraud case or legal claim until it is resolved.`,
      ],
    },
    {
      heading: "Your choices and rights",
      paragraphs: [],
      bullets: [
        "See and correct your profile at any time in My account.",
        "Change your language and notification choices.",
        "Delete listings, photos and videos you posted.",
        "Ask us for a copy of your information, or to correct it.",
        "Delete your account: see the Account deletion page (/account-deletion).",
      ],
    },
    {
      heading: "Security",
      paragraphs: [
        "Your connection to Marzeneb is encrypted (HTTPS). Database rules make sure each person can only read and change the information they are allowed to. No system is perfectly secure, so please use a strong password and never share one-time codes. Marzeneb staff will never ask for your password.",
      ],
    },
    {
      heading: "Children",
      paragraphs: ["Marzeneb is for people aged 18 and over. We do not knowingly collect information from children. If you believe a child has an account, contact us and we will remove it."],
    },
    {
      heading: "Changes to this policy",
      paragraphs: ["If we change this policy, we will update the date at the top of this page, and tell you in the app for important changes."],
    },
  ];
}

export function termsSections(): LegalSection[] {
  return [
    {
      heading: "About these terms",
      paragraphs: [
        `These terms apply to everyone who uses Marzeneb Marketplace (the website and the Android app), run by ${operator()}. By creating an account or using Marzeneb you agree to them. If you do not agree, please do not use Marzeneb.`,
      ],
    },
    {
      heading: "Your account",
      paragraphs: [],
      bullets: [
        "You must be at least 18 years old.",
        "Give true information and keep your password secret. You are responsible for what happens in your account.",
        "One account can both buy and sell.",
        "We may suspend or close accounts that break these terms or put other users at risk.",
      ],
    },
    {
      heading: "Marzeneb is a marketplace",
      paragraphs: [
        "Sellers list their own products and services and are responsible for them: their description, price, quality, legality and delivery. Marzeneb is not the seller, unless a listing clearly says so. Marzeneb does not charge buyers or sellers a commission on ordinary sales at this time; sellers can pay for optional promotions such as featured listings.",
      ],
    },
    {
      heading: "Rules for sellers",
      paragraphs: [],
      bullets: [
        "List only items and services you are allowed to sell, with honest descriptions, real photos and correct prices.",
        "Do not list illegal, stolen, counterfeit, dangerous or adult items, weapons, drugs, or anything that breaks Ethiopian law.",
        "Deliver what you sold, on time, as described, and answer buyers' messages.",
        "Follow the delivery, pickup and refund choices you show on your listing.",
      ],
    },
    {
      heading: "Rules for buyers",
      paragraphs: [],
      bullets: [
        "Read the listing before you buy and pay only through the payment options shown on Marzeneb.",
        "Confirm delivery honestly and open a dispute if something goes wrong.",
        "Do not ask sellers to move a paid order outside Marzeneb.",
      ],
    },
    {
      heading: "Payments, refunds and disputes",
      paragraphs: [
        "Payments are processed by payment providers, and an order is only marked paid after the provider confirms the payment to us. Some sellers ask you to contact them or pay by bank transfer instead; follow the instructions on the listing. If there is a problem with an order you can open a dispute, and Marzeneb staff will review it and may decide on a refund according to the evidence.",
      ],
    },
    {
      heading: "Messages, posts, videos and reviews",
      paragraphs: [
        "Do not post anything that is false, hateful, violent, sexual, harassing, spam, or that copies someone else's work. You keep ownership of what you post, but you allow Marzeneb to show it on the website and app and to use it to promote your listings. Anyone can report content, and staff may remove content that breaks these terms.",
      ],
    },
    {
      heading: "What we are responsible for",
      paragraphs: [
        "We work hard to keep Marzeneb safe and available, but we cannot guarantee that it will always work without errors or that every user is honest. As far as the law allows, Marzeneb is not responsible for losses caused by other users, by payment or delivery providers, or by events outside our control. Nothing in these terms removes rights you have under Ethiopian consumer law.",
      ],
    },
    {
      heading: "Closing your account",
      paragraphs: ["You can delete your account at any time from the Account deletion page (/account-deletion). We may close an account that breaks these terms."],
    },
    {
      heading: "Changes and contact",
      paragraphs: [
        `We may update these terms. We will change the date at the top of this page, and tell you in the app for important changes. These terms are governed by the laws of Ethiopia. Questions? Contact us ${contact()}.`,
      ],
    },
  ];
}

export function deletionSections(): LegalSection[] {
  return [
    {
      heading: "How to delete your account",
      paragraphs: [],
      bullets: [
        "Sign in to Marzeneb (website or Android app).",
        "Open this page (My account → Delete my account), or go to /account-deletion.",
        "Press “Request account deletion” and confirm.",
        `Our team checks that you have no unfinished orders, payouts or disputes, then deletes the account within ${DELETION_DAYS} days. You will see the progress in your support ticket.`,
      ],
    },
    {
      heading: "Can't sign in?",
      paragraphs: [
        `Contact us ${contact()} from the email address of your account, and write “Delete my account”. We may ask you to confirm that the account is yours.`,
      ],
    },
    {
      heading: "What is deleted",
      paragraphs: [],
      bullets: [
        "Your profile: name, phone number, photo and language.",
        "Your login: email address, password and Google or Facebook connection.",
        "Your store, listings, photos, video links, wishlist and cart.",
        "Your saved delivery addresses and payment-receiving accounts.",
      ],
    },
    {
      heading: "What we keep, and for how long",
      paragraphs: [
        "Records of completed orders and payments are kept, without your name or contact details, for as long as tax and accounting law requires. Messages you sent to other people may stay visible to them, shown as from a deleted user. Information linked to an open dispute, fraud report or legal claim is kept until it is resolved.",
      ],
    },
  ];
}

/** Subject and message of the support ticket created by "Request account deletion". */
export function deletionTicket(reason: string) {
  const cleanReason = reason.trim().slice(0, 1000);
  return {
    category: "account" as const,
    subject: "Account deletion request",
    body:
      "I want to delete my Marzeneb account and my personal data." +
      (cleanReason ? `\n\nReason: ${cleanReason}` : ""),
  };
}

/** The person must type this word to confirm (in any letter case). */
export const DELETION_CONFIRM_WORD = "DELETE";

export function isDeletionConfirmed(value: FormDataEntryValue | null) {
  return typeof value === "string" && value.trim().toUpperCase() === DELETION_CONFIRM_WORD;
}
