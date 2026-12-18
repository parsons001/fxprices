import { requireAdminUser } from "../../../lib/auth-session.js";
import { providerRunStore } from "../../../lib/jobs/provider-run-store.js";
import CronRunsAnalytics from "../../../components/admin/cron-runs-analytics.js";
import AdminSectionNavigation from "../../../components/admin/admin-section-navigation.js";
import PageHeading from "../../../components/layout/page-heading.js";
import RefreshActiveRuns from "../../../components/admin/refresh-active-runs.js";

export const metadata = { title: "Provider updates" };
export const dynamic = "force-dynamic";

export default async function AdminCronRunsPage() {
  await requireAdminUser("/admin/cron-runs");
  const runs = await providerRunStore.latest();

  return (
    <>
      <RefreshActiveRuns active />
      <PageHeading
        breadcrumb="Admin"
        title="Admin"
        description="Manage users and review provider update performance."
      />
      <main className="mx-auto max-w-[1440px] px-4 pb-10 sm:px-6 lg:px-8">
        <AdminSectionNavigation current="cron-runs" />
        <CronRunsAnalytics runs={runs} />
      </main>
    </>
  );
}
