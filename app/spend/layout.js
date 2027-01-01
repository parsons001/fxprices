import PageHeading from "../../components/layout/page-heading";
import AuthenticatedShell from "../../components/layout/authenticated-shell";

export const metadata = { title: "International card payments" };

export default function SpendLayout({ children }) {
  return (
    <AuthenticatedShell>
      <PageHeading
        breadcrumb="Spend"
        title="International card payments"
        description="Visa and Mastercard rates and historical markup."
      />
      <div className="mx-auto min-w-0 max-w-[1440px] px-4 pb-8 sm:px-6 lg:px-8">
        {children}
      </div>
    </AuthenticatedShell>
  );
}
