import { Header, Footer, getContent } from "@/components/SiteChrome";
import { getDb } from "@/lib/db";
import { publicBranchId } from "@/lib/branch";
import OrderWizard from "./OrderWizard";
export const dynamic = "force-dynamic";
export const metadata = { title: "Order Online — Toast & Roast" };

export default async function OrderPage({ searchParams }) {
  const content = await getContent();
  const db = await getDb();
  // Always resolve to ONE real branch — falls back to the Main branch
  // instead of showing every branch's menu merged together if a link
  // ever forgets to pass ?branch=.
  const branchId = await publicBranchId(searchParams?.branch);
  const categories = await db.prepare("SELECT * FROM Categories WHERE IsActive=true AND BranchId=$1 ORDER BY DisplayOrder").all(branchId);
  const items = await db.prepare("SELECT * FROM MenuItems WHERE IsActive=true AND BranchId=$1 ORDER BY DisplayOrder").all(branchId);
  const tables = await db.prepare("SELECT * FROM Tables WHERE IsActive=true AND BranchId=$1 ORDER BY DisplayOrder").all(branchId);
  const settingsRows = await db.prepare("SELECT * FROM Settings").all();
  const settings = Object.fromEntries(settingsRows.map(s => [s.SettingKey, s.SettingValue]));
  return (
    <>
      <Header content={content} />
      <main className="section container">
        <h2>Order to Your Table</h2>
        <OrderWizard categories={categories} items={items} tables={tables} settings={settings} />
      </main>
      <Footer content={content} />
    </>
  );
}
