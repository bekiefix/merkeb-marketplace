import { data } from "react-router";
import type { Route } from "./+types/home";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { DepartmentCard } from "../components/DepartmentCard";
import { LogoMark } from "../components/Logo";
import { CategoryNav } from "../components/CategoryNav";
import { ListingGrid } from "../components/ListingGrid";
import { StoreCard } from "../components/StoreCard";
import { SectionHeader } from "../components/SectionHeader";
import { BadgeCheckIcon, BoxIcon, ChatIcon, DownloadIcon, ShieldIcon, ToolIcon } from "../components/icons";
import { getHeaderUser } from "../modules/auth/session.server";
import { findListings, getNewestStores, getTopCategories } from "../modules/catalog/listings.server";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Merkeb — Buy and sell products, digital goods and services" },
    {
      name: "description",
      content: "Merkeb is Ethiopia's multi-vendor marketplace for physical products, digital products and services.",
    },
    { name: "theme-color", content: "#0f4c4a" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, headerUser } = await getHeaderUser(request);
  const [categories, products, services, stores] = await Promise.all([
    getTopCategories(supabase),
    findListings(supabase, { departments: ["physical", "digital"], limit: 8 }),
    findListings(supabase, { departments: ["service"], limit: 6 }),
    getNewestStores(supabase, 6),
  ]);
  return data({ headerUser, categories, products, services, stores }, { headers });
}

const departments = [
  {
    title: "Physical products",
    href: "/d/physical",
    icon: <BoxIcon className="h-6 w-6" />,
    description: "Electronics, fashion, home goods and more, delivered by trusted sellers.",
    examples: ["Electronics", "Fashion", "Home", "Beauty"],
  },
  {
    title: "Digital products",
    href: "/d/digital",
    icon: <DownloadIcon className="h-6 w-6" />,
    description: "E-books, templates, courses, music and design assets with secure downloads.",
    examples: ["E-books", "Courses", "Templates", "Music"],
  },
  {
    title: "Services",
    href: "/d/service",
    icon: <ToolIcon className="h-6 w-6" />,
    description: "Hire skilled professionals for design, writing, tutoring, repairs and more.",
    examples: ["Design", "Writing", "Tutoring", "Repairs"],
  },
];

const trustPoints = [
  { icon: <BadgeCheckIcon className="h-6 w-6" />, title: "Verified sellers", text: "Look for the verified badge on approved stores." },
  { icon: <ShieldIcon className="h-6 w-6" />, title: "Buyer protection", text: "Open a dispute if an order doesn't arrive as described." },
  { icon: <ChatIcon className="h-6 w-6" />, title: "Support in 5 languages", text: "English, Amharic, Afaan Oromoo, Arabic and French." },
];

export default function Home({ loaderData }: Route.ComponentProps) {
  const { headerUser, categories, products, services, stores } = loaderData;

  return (
    <div className="flex min-h-screen flex-col">
      <p className="bg-gold-100 px-4 py-2 text-center text-xs font-medium text-gold-900">
        Merkeb prototype: test data only. No real payments are processed.
      </p>

      <SiteHeader user={headerUser} />
      <CategoryNav categories={categories} />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-brand-700 text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:py-24 md:grid-cols-[1.4fr_1fr]">
            <div>
              <p className="inline-block rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-gold-300">
                Free to list · Safe to buy
              </p>
              <h1 className="mt-5 text-4xl font-bold leading-tight sm:text-5xl">
                Everything Ethiopia buys and sells, <span className="text-gold-400">in one place.</span>
              </h1>
              <p className="mt-5 max-w-xl text-lg text-brand-100">
                Discover products, digital goods and services from sellers across every city.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href="#departments" className="rounded-full bg-gold-400 px-6 py-3 font-semibold text-ink hover:bg-gold-300">
                  Start shopping
                </a>
                <a href="/seller" className="rounded-full border border-brand-300 px-6 py-3 font-semibold text-white hover:bg-brand-600">
                  Open a free store
                </a>
              </div>
            </div>
            <div className="hidden justify-center md:flex">
              <div className="flex h-64 w-64 items-center justify-center rounded-full bg-brand-600 ring-8 ring-brand-800">
                <LogoMark size={160} variant="white" />
              </div>
            </div>
          </div>
        </section>

        {/* Departments */}
        <section id="departments" className="mx-auto max-w-6xl px-4 py-16">
          <SectionHeader eyebrow="Departments" title="Shop by department" />
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {departments.map((d) => (
              <DepartmentCard key={d.title} {...d} />
            ))}
          </div>
        </section>

        {/* Newest products */}
        <section className="mx-auto max-w-6xl px-4 pb-16">
          <SectionHeader eyebrow="Just listed" title="New products" linkLabel="View all" linkHref="/d/physical" />
          <div className="mt-8">
            <ListingGrid cards={products} emptyText="No products listed yet." />
          </div>
        </section>

        {/* Services */}
        <section className="bg-white py-16">
          <div className="mx-auto max-w-6xl px-4">
            <SectionHeader eyebrow="Services" title="Hire trusted professionals" linkLabel="View all" linkHref="/d/service" />
            <div className="mt-8">
              <ListingGrid cards={services} emptyText="No services listed yet." />
            </div>
          </div>
        </section>

        {/* Stores */}
        {stores.length > 0 && (
          <section className="mx-auto max-w-6xl px-4 py-16">
            <SectionHeader eyebrow="Stores" title="New on Merkeb" />
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {stores.map((store) => (
                <StoreCard key={store.slug} store={store} />
              ))}
            </div>
          </section>
        )}

        {/* Trust */}
        <section className="mx-auto max-w-6xl px-4 pt-4">
          <div className="grid gap-8 rounded-2xl border border-brand-100 bg-white p-8 sm:grid-cols-3">
            {trustPoints.map((point) => (
              <div key={point.title} className="flex gap-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold-100 text-gold-800">
                  {point.icon}
                </span>
                <div>
                  <p className="font-semibold text-ink">{point.title}</p>
                  <p className="mt-1 text-sm text-slate-600">{point.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
