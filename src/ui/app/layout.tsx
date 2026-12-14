import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppProvider } from "@/lib/store";
import { DatasetProvider } from "@/lib/dataset";

export const metadata: Metadata = {
  description:
    "Lập, phê duyệt, công bố và tra cứu lịch thi học phần.",
};

export const viewport: Viewport = {
  themeColor: "#F7F8FA",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>
        {/* AppProvider đứng ngoài để DatasetProvider biết vai trò người dùng:
            chỉ giáo vụ mới gọi /api/dataset (route này đã được chặn bằng phiên). */}
        <AppProvider>
          <DatasetProvider>{children}</DatasetProvider>
        </AppProvider>
      </body>
    </html>
  );
}

