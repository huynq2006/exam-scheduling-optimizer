/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,

  // Không quảng cáo phiên bản Next.js trong header `X-Powered-By`.
  poweredByHeader: false,

  async headers() {
    // Header an toàn áp cho mọi route. Không đặt CSP ở đây vì giao diện dùng
    // inline style của Tailwind + script dev overlay; CSP cần khảo sát riêng.
    const securityHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ];

    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // Response API chứa dữ liệu cá nhân: cấm mọi cache (kể cả cache của
        // proxy/trình duyệt), để đăng xuất là không còn bản sao nào đọc lại được.
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" }],
      },
    ];
  },

  async redirects() {
    return [
      { source: "/dashboard", destination: "/overview", permanent: false },
      { source: "/inputs", destination: "/exam-data", permanent: false },
      { source: "/query", destination: "/students", permanent: false },
      { source: "/import", destination: "/exam-status-import", permanent: false },
      { source: "/solve", destination: "/schedule-run", permanent: false },
      { source: "/solution", destination: "/published-schedule", permanent: false },
      { source: "/params", destination: "/schedule-settings", permanent: false },
      { source: "/my-rooms", destination: "/my-exam-rooms", permanent: false },
    ];
  },
};

export default nextConfig;

