/** @type {import('next').NextConfig} */
export default {
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer", "postgres"],
  // The nav says Desk / Family / Owner; the real paths are named after the people.
  async redirects() {
    return [
      { source: "/owner", destination: "/anand", permanent: false },
      { source: "/desk", destination: "/karthik", permanent: false },
      { source: "/karthik/:rest+", destination: "/karthik", permanent: false },
    ];
  },
};
