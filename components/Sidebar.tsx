"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Lang } from "@/lib/i18n";
import { STR } from "@/lib/i18n";
import { logout } from "@/app/auth-actions";
import LangToggle from "./LangToggle";

export default function Sidebar({
  lang,
  setLang,
}: {
  lang: Lang;
  setLang: (lang: Lang) => void;
}) {
  const t = STR[lang];
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // The phone menu closes itself after a link is followed.
  useEffect(() => setOpen(false), [pathname]);

  const uk = lang === "uk";
  const main: { href: string; label: string; active: boolean }[] = [
    { href: "/", label: t.navOrders, active: pathname === "/" },
    { href: "/clients", label: t.navCustomers, active: pathname.startsWith("/clients") },
    { href: "/pending-replies", label: t.navPendingReplies, active: pathname.startsWith("/pending-replies") },
    { href: "/menu", label: t.navMenu, active: pathname.startsWith("/menu") },
  ];
  const more: { href: string; label: string; active: boolean }[] = [
    { href: "/training", label: uk ? "Тренування" : "Training", active: pathname.startsWith("/training") },
    { href: "/import", label: uk ? "Імпорт історії" : "Import history", active: pathname.startsWith("/import") },
    { href: "/setup", label: t.navSettings, active: pathname.startsWith("/setup") },
  ];
  const website = { href: "/website", label: uk ? "Публічний сайт" : "Public website", active: pathname.startsWith("/website") };

  const linkClass = (active: boolean, extra = "") =>
    `block px-3 py-1.5 rounded ${extra} ${active ? "bg-stone-900 text-white" : "text-stone-500 hover:bg-stone-100"}`;

  return (
    <>
      {/* Phones: a bar with the brand and a menu button (the side column below is desktop only). */}
      <div className="mobile-nav-bar md:hidden fixed top-0 inset-x-0 z-30 bg-[#FAF6EF]/95 backdrop-blur border-b border-stone-200">
        <div className="flex items-center justify-between px-4 h-12">
          <p className="font-serif text-base leading-tight">
            {t.brand1} <span className="text-stone-400 italic">{t.brand2}</span>
          </p>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={uk ? "Меню" : "Menu"}
            className="h-9 px-3 rounded border border-stone-300 text-[13px] text-stone-700 bg-white"
          >
            {open ? "✕" : "☰"} {uk ? "Меню" : "Menu"}
          </button>
        </div>
        {open && (
          <nav className="px-3 pb-3 pt-1 border-t border-stone-200 bg-[#FAF6EF] max-h-[calc(100vh-3rem)] overflow-y-auto text-[15px]">
            <div className="space-y-1">
              {[...main, ...more].map((l) => (
                <Link key={l.href} href={l.href} className={linkClass(l.active, "py-2.5")}>
                  {l.label}
                </Link>
              ))}
            </div>
            <div className="mt-3 pt-3 border-t border-stone-200">
              <Link href={website.href} className={linkClass(website.active, "py-2.5")}>
                {website.label}
              </Link>
            </div>
            <div className="mt-3 pt-3 border-t border-stone-200 flex items-center justify-between px-3">
              <LangToggle lang={lang} setLang={setLang} />
              <form action={logout}>
                <button className="text-[13px] text-stone-500 py-2">{uk ? "Вийти" : "Log out"}</button>
              </form>
            </div>
          </nav>
        )}
      </div>

      <aside className="w-56 shrink-0 border-r border-stone-200 bg-white/60 px-5 py-6 hidden md:flex md:flex-col">
        <div className="mb-6">
          <p className="font-serif text-lg leading-tight">{t.brand1}</p>
          <p className="font-serif text-lg leading-tight text-stone-400 italic">{t.brand2}</p>
        </div>
        <LangToggle lang={lang} setLang={setLang} />
        <nav className="space-y-1 text-[14px] mt-6">
          {main.map((l) => (
            <Link key={l.href} href={l.href} className={linkClass(l.active)}>
              {l.label}
            </Link>
          ))}
          <span className="block px-3 py-1.5 rounded text-stone-300 cursor-default">{t.navCalendar}</span>
          {more.map((l) => (
            <Link key={l.href} href={l.href} className={linkClass(l.active)}>
              {l.label}
            </Link>
          ))}
        </nav>
        {/* The public website is its own thing — kept apart from the agent tools above. */}
        <nav className="text-[14px] mt-4 pt-4 border-t border-stone-200">
          <Link href={website.href} className={linkClass(website.active)}>
            {website.label}
          </Link>
        </nav>
        <form action={logout} className="mt-auto pt-6">
          <button className="text-[12px] text-stone-400 hover:text-stone-700">Вийти</button>
        </form>
      </aside>
    </>
  );
}
