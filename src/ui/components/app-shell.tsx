"use client";

import { PAGE_TITLES } from "@/lib/page-titles";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  Columns3,
  Database,
  FileUp,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorCog,
  Play,
  Search,
  SlidersHorizontal,
  Table2,
} from "lucide-react";
import { cn } from "@/lib/utils";

import { useApp } from "@/lib/store";
import type { Role } from "@/lib/types";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  group: string;
}

const GIAOVU_NAV: NavItem[] = [
  { href: "/overview", label: PAGE_TITLES["overview"], icon: LayoutDashboard, group: "Kỳ thi" },
  { href: "/exam-data", label: PAGE_TITLES["exam-data"], icon: Database, group: "Chuẩn bị kỳ thi" },
  { href: "/exam-status-import", label: PAGE_TITLES["exam-status-import"], icon: FileUp, group: "Chuẩn bị kỳ thi" },
  { href: "/students", label: PAGE_TITLES["students"], icon: Search, group: "Chuẩn bị kỳ thi" },
  { href: "/schedule-settings", label: "Cấu hình xếp lịch", icon: SlidersHorizontal, group: "Lập và duyệt lịch" },
  { href: "/schedule-run", label: PAGE_TITLES["schedule-run"], icon: Play, group: "Lập và duyệt lịch" },
  { href: "/review", label: PAGE_TITLES["review"], icon: Columns3, group: "Lập và duyệt lịch" },
  { href: "/published-schedule", label: PAGE_TITLES["published-schedule"], icon: Table2, group: "Tổ chức thi" },
  { href: "/algorithm-compare", label: "So sánh thuật toán", icon: FlaskConical, group: "Đối chứng thuật toán" },
];

const SINHVIEN_NAV: NavItem[] = [
  { href: "/my-exams", label: PAGE_TITLES["my-exams"], icon: Table2, group: "Lịch thi" },
  { href: "/my-exam-rooms", label: "Phòng thi của tôi", icon: MonitorCog, group: "Lịch thi" },
];

const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  giaovu: GIAOVU_NAV,
  sinhvien: SINHVIEN_NAV,
};

/** Trang mặc định của từng vai trò. */
const HOME_BY_ROLE: Record<Role, string> = {
  giaovu: "/overview",
  sinhvien: "/my-exams",
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, hydrated, logout } = useApp();
  const route = usePathname();
  const pathname =
    route === "/my-exam-rooms"
      ? "/my-exams"
      : route === "/checks"
        ? "/exam-data"
        : route === "/exam-status-import"
          ? "/students"
          : route === "/schedule-settings"
            ? "/schedule-run"
            : route;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const scrollRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [route]);

  // Đổi trang thì đưa vùng nội dung về đầu. Cần thiết vì trang cuộn trong
  // <main>, không phải trong cửa sổ, nên trình duyệt không tự làm việc này.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [route]);

  // Menu điện thoại đang mở thì khoá cuộn nền, tránh trang trôi phía sau.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.setAttribute("data-scroll-lock", "");
    return () => root.removeAttribute("data-scroll-lock");
  }, [open]);

  const role: Role | null = user?.role ?? null;
  const items = role ? NAV_BY_ROLE[role] : [];

  // Chưa đăng nhập -> về trang đăng nhập.
  useEffect(() => {
    if (hydrated && !user) router.replace("/login");
  }, [hydrated, user, router]);

  // Đã đăng nhập nhưng mở trang của vai trò khác -> đưa về trang của mình.
  // Sinh viên không được xem dữ liệu xếp lịch, giáo vụ không cần trang tra cứu cá nhân.
  useEffect(() => {
    if (!hydrated || !role) return;
    const allowed = NAV_BY_ROLE[role].some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
    if (!allowed) router.replace(HOME_BY_ROLE[role]);
  }, [hydrated, role, pathname, router]);

  if (!hydrated || !user || !role) {
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="flex items-center gap-2 text-sm text-ink-400">
          <span className="h-2 w-2 animate-pulse rounded-full bg-accent-500" />
          Đang tải…
        </div>
      </div>
    );
  }

  const groups = Array.from(new Set(items.map((i) => i.group)));
  const isStudent = role === "sinhvien";

  function handleLogout() {
    logout();
    router.replace("/login");
  }

  const nav = (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2.5 px-5 py-5">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent-600 text-[13px] font-bold text-white">
          LT
        </span>
        <div className="leading-tight">
          <p className="text-[13.5px] font-semibold tracking-tight text-ink-900">Hệ thống xếp lịch thi</p>
          <p className="text-[11px] text-ink-400">{isStudent ? "Cổng sinh viên" : "Phòng Đào tạo"}</p>
        </div>
      </div>

      <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {groups.map((group) => (
          <div key={group}>
            {group && <p className="mb-1.5 px-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-500">
              {group}
            </p>}
            <ul className="space-y-0.5">
              {items
                .filter((i) => i.group === group)
                .map((item) => {
                  const active =
                    pathname === item.href ||
                    (item.href !== "/overview" && pathname.startsWith(`${item.href}/`));
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "focus-ring group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                          active
                            ? "bg-accent-600 text-white shadow-card"
                            : "text-ink-700 hover:bg-white/70 hover:text-ink-900",
                        )}
                      >
                        <Icon
                          className={cn("h-4 w-4 shrink-0", active ? "text-white" : "text-ink-400")}
                          strokeWidth={1.9}
                        />
                        <span className="leading-5">{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-ink-200 p-3">
        <div className="rounded-lg bg-white p-2.5 ring-1 ring-ink-200">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink-100 text-[11px] font-semibold text-ink-600">
              {user.name.split(" ").slice(-1)[0]?.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-semibold text-ink-900">{user.name}</p>
              <p className="truncate text-[10.5px] text-ink-400">{user.dept}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="focus-ring mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-ink-200 bg-white px-2 py-1.5 text-[11.5px] font-medium text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-900"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.9} />
            Đăng xuất
          </button>
        </div>
      </div>
    </div>
  );

  const currentLabel = route === "/exam-status-import" ? PAGE_TITLES["exam-status-import"] :
    items.find((i) => pathname === i.href || (i.href !== "/overview" && pathname.startsWith(`${i.href}/`)))
      ?.label ??
    items[0]?.label ??
    "";

  return (
    <div className="flex h-screen h-dvh overflow-hidden">
      <title>{currentLabel + " | Hệ thống xếp lịch thi"}</title>
      {!isStudent && (
        <aside className="hidden w-[248px] shrink-0 border-r border-ink-200 bg-ink-100/60 lg:block">
          {nav}
        </aside>
      )}

      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-900/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64 border-r border-ink-200 bg-ink-100">{nav}</div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        {isStudent ? (
          <header className="flex justify-between items-center px-5 h-14 bg-white border-b">
            <span className="text-sm font-semibold text-accent-800">Cổng sinh viên</span>
            <button className="flex gap-2 items-center text-sm text-ink-700" onClick={handleLogout}>
              <LogOut size={16} />
              Đăng xuất
            </button>
          </header>
        ) : (
          <header className="lg:hidden z-30 flex h-14 shrink-0 items-center gap-3 border-b border-ink-200 bg-ink-50/85 px-4 backdrop-blur lg:px-8">
            <button
              onClick={() => setOpen(true)}
              className="focus-ring rounded-md p-1.5 text-ink-500 hover:bg-ink-100 lg:hidden"
              aria-label="Mở menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-ink-400">
              <span className="hidden sm:inline">Hệ thống xếp lịch thi</span>
              <ChevronRight className="hidden h-3.5 w-3.5 sm:inline" />
              <span className="truncate font-medium text-ink-700">{currentLabel}</span>
            </div>
          </header>
        )}

        <main ref={scrollRef} data-scroll-region className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1180px] px-4 py-6 lg:px-8 lg:py-6">
            <div className="animate-rise">{children}</div>
          </div>
        </main>
      </div>
    </div>
  );
}
