/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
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
