/** @type {import('next').NextConfig} */
const nextConfig = {
  /* config options here */
  cacheComponents: true,
  // Hide the floating Next.js badge in dev; compile/runtime errors still show.
  devIndicators: false,
  partialPrefetching: true,
};

export default nextConfig;
