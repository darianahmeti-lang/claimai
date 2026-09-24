import type { Metadata } from "next";
import "./archive.css";

export const metadata: Metadata = {
  title: "Darian Ahmeti — The Future Archive",
  description: "An archive of the life I am building.",
  robots: { index: false, follow: false },
};

export default function FutureArchiveLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
