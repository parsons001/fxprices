import { requireAdminUser } from "../../../lib/auth-session.js";
import { cronRunStore } from "../../../lib/db/cron-run-store.js";
import CronRunsAnalytics from "../../../components/admin/cron-runs-analytics.js";
import AdminSectionNavigation from "../../../components/admin/admin-section-navigation.js";
import PageHeading from "../../../components/layout/page-heading.js";
import RefreshActiveRuns from "../../../components/admin/refresh-active-runs.js";
import ProviderJobs from "../../../components/admin/provider-jobs.js";
import { quoteJobStore } from "../../../lib/db/quote-job-store.js";
import { PROVIDERS } from "../../../lib/quotes/quote-jobs.js";

export const metadata = { title: "Provider Update Analytics" };
export const dynamic = "force-dynamic";

export default async function AdminCronRunsPage({ searchParams }) {
  await requireAdminUser("/admin/cron-runs");
  const query = await searchParams;
  const page = (value) =>
    /^\d+$/.test(String(value ?? ""))
      ? Math.min(100000, Math.max(1, Number(value)))
      : 1;
  const filters = {
    provider: PROVIDERS.includes(query?.provider) ? query.provider : "",
    runId:
      typeof query?.runId === "string" ? query.runId.trim().slice(0, 100) : "",
    activePage: page(query?.activePage),
    completedPage: page(query?.completedPage),
  };
  const [runs, jobs] = await Promise.all([
    cronRunStore.latest(),
    quoteJobStore.dashboard(filters),
  ]);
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
        <ProviderJobs jobs={jobs} filters={filters} />
        <CronRunsAnalytics runs={runsWithBatches} />
      </main>
    </>
  );
}
