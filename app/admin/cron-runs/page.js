import { requireAdminUser } from "../../../lib/auth-session.js";
import { cronRunStore } from "../../../lib/db/cron-run-store.js";
import CronRunsAnalytics from "../../../components/admin/cron-runs-analytics.js";
import AdminSectionNavigation from "../../../components/admin/admin-section-navigation.js";
import PageHeading from "../../../components/layout/page-heading.js";
import RefreshActiveRuns from "../../../components/admin/refresh-active-runs.js";
import { quoteJobStore } from "../../../lib/db/quote-job-store.js";

export const metadata = { title: "Provider Update Analytics" };
export const dynamic = "force-dynamic";

export default async function AdminCronRunsPage() {
  await requireAdminUser("/admin/cron-runs");
  const runs = await cronRunStore.latest();
  const batchesByRun = await quoteJobStore.batchStatuses(
    runs.map((run) => run._id.toString()),
  );
  const runsWithBatches = runs.map((run) => ({
    ...run,
    batches: batchesByRun.get(run._id.toString()) ?? [],
  }));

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
        <CronRunsAnalytics runs={runsWithBatches} />
      </main>
    </>
  );
}
