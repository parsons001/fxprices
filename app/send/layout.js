import PageHeading from "../../components/layout/page-heading";
import AuthenticatedShell from "../../components/layout/authenticated-shell";

export const metadata = { title: "Send" };

export default function ConvertLayout({ children }) {
  return (
    <AuthenticatedShell>
      <PageHeading
        breadcrumb="Send"
        title="International payments rates"
        description="Bank-transfer quotes, provider fees and historical markup."
      />
      <div className="mx-auto min-w-0 max-w-[1440px] px-4 pb-8 sm:px-6 lg:px-8">
        {children}
      </div>
    </AuthenticatedShell>
  );
}
