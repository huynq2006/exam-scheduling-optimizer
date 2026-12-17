"use client";
import { useState, useEffect } from "react";
import type { PublishedSchedule } from "./types";

export interface Draft {
  id: number;
  title: string;
  base: number;
  total: number;
  rooms: number;
  dailyExcess: number;
  shortRest: number;
  roomSessions: number;
  peakRooms: number;
  days: number;
  times: number;
  roomsOnly: number;
  seatsOnly: number;
  created: string;
}

export function usePlans() {
  const [data, setData] = useState<{ published: PublishedSchedule | null; drafts: Draft[] }>();
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load(path: string) {
      const res = await fetch("/api/schedule/" + path, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error("Không tải được lịch và phương án chờ duyệt.");
      return res.json();
    }
    Promise.all([load("published"), load("drafts?baseline=1")])
      .then(([published, drafts]) => {
        if (!controller.signal.aborted) setData({ published, drafts });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [nonce]);
  function refresh() {
    setData(undefined);
    setError("");
    setNonce((n) => n + 1);
  }
  const activeId = data?.published?.maPa;
  const baseline = data?.drafts.find((d) => Number(d.id) === Number(activeId));
  const drafts = data?.drafts.filter((d) => d !== baseline) ?? [];
  return { published: data?.published, drafts, baseline, loading: !data && !error, error, refresh };
}
