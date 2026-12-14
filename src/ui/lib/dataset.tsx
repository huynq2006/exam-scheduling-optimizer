"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useApp } from "./store";
import type { Enrollment, Room, Slot, Subject } from "./types";

/**
 * Dữ liệu đầu vào lấy từ MySQL qua /api/dataset.
 *
 * Trước đây các trang import thẳng hằng số từ `lib/data.ts` (dữ liệu bịa trong
 * bundle). Giờ chúng đọc qua context này, nên mọi con số trên giao diện là dữ
 * liệu thật trong DB.
 *
 * KHÔNG chứa danh sách sinh viên: đó là dữ liệu cá nhân. Dashboard chỉ cần
 * `studentCount`, còn tra cứu chi tiết đi qua /api/students (có lọc + giới hạn).
 */

export interface Dataset {
  subjects: Subject[];
  rooms: Room[];
  slots: Slot[];
  studentCount: number;
  enrollment: Enrollment[];
}

interface DatasetState extends Dataset {
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const EMPTY: Dataset = {
  subjects: [],
  rooms: [],
  slots: [],
  studentCount: 0,
  enrollment: [],
};

const DatasetContext = createContext<DatasetState | null>(null);

export function DatasetProvider({ children }: { children: React.ReactNode }) {
  const { user, hydrated } = useApp();
  const [data, setData] = useState<Dataset>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const isStaff = user?.role === "giaovu";

  useEffect(() => {
    // Chờ biết vai trò rồi mới gọi: sinh viên không có quyền đọc route này, gọi
    // sớm chỉ tạo ra 403 trong log của trình duyệt.
    if (!hydrated) return;

    if (!isStaff) {
      setData(EMPTY);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch("/api/dataset", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json();
        if (res.status === 401 || res.status === 403) {
          throw new Error("Phiên đăng nhập đã hết hạn hoặc không đủ quyền. Vui lòng đăng nhập lại.");
        }
        if (!res.ok) throw new Error(body?.error ?? `Lỗi ${res.status}`);
        return body as Dataset;
      })
      .then((body) => {
        if (cancelled) return;
        setData({
          subjects: body.subjects ?? [],
          rooms: body.rooms ?? [],
          slots: body.slots ?? [],
          studentCount: Number(body.studentCount ?? 0),
          enrollment: body.enrollment ?? [],
        });
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [nonce, hydrated, isStaff]);

  const value = useMemo<DatasetState>(
    () => ({ ...data, loading, error, reload: () => setNonce((n) => n + 1) }),
    [data, loading, error],
  );

  return <DatasetContext.Provider value={value}>{children}</DatasetContext.Provider>;
}

export function useDataset(): DatasetState {
  const ctx = useContext(DatasetContext);
  if (!ctx) throw new Error("useDataset phải dùng bên trong DatasetProvider");
  return ctx;
}

