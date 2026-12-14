"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { DEFAULT_PARAMS } from "./data";
import type { SolveResult, SolverParams, User } from "./types";

// v4: phiên đăng nhập do server quản lý bằng cookie HttpOnly có chữ ký, nên
// KHÔNG lưu `user` trong localStorage nữa (trước đây chỉ cần sửa localStorage là
// thành giáo vụ). Chỉ tham số bộ giải và kết quả lần chạy gần nhất nằm ở máy.
const STORAGE_KEY = "exam-scheduler-cpsat-v4";

interface PersistedState {
  params: SolverParams;
  result: SolveResult | null;
}

interface LoginResult {
  ok: boolean;
  message: string;
}

interface AppState extends PersistedState {
  user: User | null;
  hydrated: boolean;
  login: (username: string, password: string) => Promise<LoginResult>;
  logout: () => void;
  saveParams: (params: SolverParams) => void;
  runSolver: (params: SolverParams) => Promise<LoginResult>;
  clearResult: () => void;
}

const AppContext = createContext<AppState | null>(null);

function initialState(): PersistedState & { user: User | null } {
  return { params: DEFAULT_PARAMS, result: null, user: null };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PersistedState & { user: User | null }>(initialState);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;

    // 1. Tham số và kết quả lần chạy trước (không phải dữ liệu nhạy cảm).
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        setState((prev) => ({
          ...prev,
          params: { ...DEFAULT_PARAMS, ...parsed.params },
          result: parsed.result ?? null,
        }));
      }
    } catch {
      /* dữ liệu hỏng thì dùng mặc định */
    }

    // 2. Phiên đăng nhập: hỏi server, vì cookie HttpOnly mà client thì không đọc
    //    được nội dung. Không có phiên -> ở lại trạng thái chưa đăng nhập.
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (res) => (res.ok ? ((await res.json()) as { user: User | null }) : null))
      .then((body) => {
        if (!cancelled && body?.user) setState((prev) => ({ ...prev, user: body.user }));
      })
      .catch(() => {
        /* mất mạng: coi như chưa đăng nhập */
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ params: state.params, result: state.result } satisfies PersistedState),
      );
    } catch {
      /* bỏ qua khi trình duyệt chặn lưu trữ */
    }
  }, [state.params, state.result, hydrated]);

  const login = useCallback(async (username: string, password: string): Promise<LoginResult> => {
    const raw = username.trim();
    if (!raw) return { ok: false, message: "Vui lòng nhập tên đăng nhập hoặc mã sinh viên." };

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: raw, password }),
      });
      const data = (await res.json().catch(() => null)) as
        | { user?: User; error?: string }
        | null;

      if (!res.ok || !data?.user) {
        return { ok: false, message: data?.error ?? `Đăng nhập thất bại (${res.status}).` };
      }

      // Server đã đặt cookie phiên; client chỉ giữ bản sao để hiển thị.
      setState((prev) => ({ ...prev, user: data.user as User }));
      return { ok: true, message: "" };
    } catch (err) {
      return {
        ok: false,
        message: `Không gọi được máy chủ: ${(err as Error).message}`,
      };
    }
  }, []);

  const logout = useCallback(() => {
    // Nhờ server xoá cookie HttpOnly; lỗi mạng cũng không sao vì client đã bỏ
    // trạng thái và middleware sẽ chặn ngay khi cookie hết hạn.
    void fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setState((prev) => ({ ...prev, user: null, result: null }));
  }, []);

  const saveParams = useCallback((params: SolverParams) => {
    setState((prev) => ({ ...prev, params }));
  }, []);

  const clearResult = useCallback(() => {
    setState((prev) => ({ ...prev, result: null }));
  }, []);

  const runSolver = useCallback(async (params: SolverParams) => {
    try {
      const res = await fetch("/api/solve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const data = await res.json();

      if (res.status === 401) {
        // Phiên đã hết hạn (cookie 8 giờ): bỏ user để AppShell đưa về trang đăng nhập.
        setState((prev) => ({ ...prev, user: null }));
        return { ok: false, message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." };
      }

      if (!res.ok) {
        return { ok: false, message: data?.error ?? `Bộ giải trả về lỗi ${res.status}.` };
      }

      if (data.localRepair) return {ok:true,message:`Đã lưu bản nháp #${data.maPa} sau khi chuyển nhóm gặp sự cố.`};
      const result: SolveResult = {
        sessions: (data.sessions ?? []).map((s: Record<string, unknown>) => ({
          maLich: Number(s.ma_lich),
          maMon: String(s.ma_mon),
          maPhong: String(s.ma_phong),
          maKhung: Number(s.ma_khung),
        })),
        slotSnapshot: (data.slotSnapshot ?? []).map((s: Record<string, unknown>) => ({
          maKhung: Number(s.maKhung),
          ngayThi: String(s.ngayThi),
          caThi: Number(s.caThi),
          gioBd: String(s.gioBd),
          gioKt: String(s.gioKt),
        })),
        registrations: (data.registrations ?? []).map((r: Record<string, unknown>) => ({
          maSv: String(r.ma_sv),
          maLich: Number(r.ma_lich),
          soMay: Number(r.so_may),
          diem: r.diem === null || r.diem === undefined ? null : Number(r.diem),
        })),
        unscheduled: (data.unscheduled ?? []).map((u: Record<string, unknown>) => ({
          maSv: String(u.maSv),
          maMon: String(u.maMon),
        })),
        stats: {
          status: data.stats?.status ?? "UNKNOWN",
          solveTime: data.stats?.solve_time ?? 0,
          objective: data.stats?.cost ?? data.stats?.objective ?? 0,
          bestBound: data.stats?.best_bound ?? 0,
          roomsOpened: data.stats?.rooms_opened ?? 0,
          sessions: data.stats?.sessions ?? 0,
          unscheduledSubjects: data.stats?.unscheduled_subjects ?? 0,
          dailyExcess: data.stats?.daily_excess,
          shortRest: data.stats?.short_rest,
          peakRooms: data.stats?.peak_rooms,
          algorithm: data.stats?.algorithm ?? data.algorithm ?? "CP-SAT",
        },
        ranAt: new Date().toISOString(),
        params,
        comparison: data.comparison ?? undefined,
      };

      setState((prev) => ({ ...prev, result }));
      return {
        ok: true,
        message: `Phương án #${data.maPa} đã được lưu để duyệt (thuật toán ${
          data.algorithm ?? data.stats?.algorithm ?? "CP-SAT"
        }).`,
      };
    } catch (err) {
      return { ok: false, message: `Không gọi được API bộ giải: ${(err as Error).message}` };
    }
  }, []);

  const value = useMemo<AppState>(
    () => ({
      ...state,
      hydrated,
      login,
      logout,
      saveParams,
      runSolver,
      clearResult,
    }),
    [state, hydrated, login, logout, saveParams, runSolver, clearResult],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp phải dùng bên trong AppProvider");
  return ctx;
}
