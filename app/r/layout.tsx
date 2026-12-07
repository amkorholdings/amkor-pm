export const metadata = { title: "Amkor — review", robots: { index: false, follow: false } };

export default function ReviewLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-2xl space-y-4 p-4">{children}</main>;
}
