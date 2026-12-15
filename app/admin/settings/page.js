import { requireAdminUser } from "../../../lib/auth-session.js";
import { getCurrencySettings } from "../../../lib/config/currencies.js";
import AdminSectionNavigation from "../../../components/admin/admin-section-navigation.js";
import QuoteSettingsForm from "../../../components/admin/quote-settings-form.js";
import PageHeading from "../../../components/layout/page-heading.js";

export const metadata = { title: "Provider settings" };
export const dynamic = "force-dynamic";

export default async function AdminQuoteSettingsPage() {
  await requireAdminUser("/admin/settings");
  const settings = await getCurrencySettings();

  return (
    <>
      <PageHeading
        breadcrumb="Admin"
        title="Admin"
        description="Manage users, provider updates, and provider settings."
      />
      <main className="mx-auto max-w-[1440px] px-4 pb-10 sm:px-6 lg:px-8">
        <AdminSectionNavigation current="settings" />
        <QuoteSettingsForm settings={settings} />
      </main>
    </>
  );
}
