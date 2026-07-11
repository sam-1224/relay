import { Sidebar } from "../sidebar";
import BillingClient from "./billing-client";

export default function BillingPage() {
  return (
    <div className="flex h-screen">
      <Sidebar active="Billing" />
      <BillingClient />
    </div>
  );
}
