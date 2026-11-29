import type { Metadata } from "next";
import { AdminClient } from "./admin-client";

export const metadata: Metadata = {
  title: "Admin credentials",
  description: "Create and manage host credentials behind a passkey",
};

export default function AdminPage() {
  return <AdminClient />;
}
