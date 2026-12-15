import { requireAdminUser } from "../../lib/auth-session.js";
import { getDatabase } from "../../lib/db/mongodb.js";
import { roleForUser } from "../../lib/user-roles.js";
import AdminUsersTable from "../../components/admin/admin-users-table.js";
import AdminSectionNavigation from "../../components/admin/admin-section-navigation.js";
import PageHeading from "../../components/layout/page-heading.js";

export const metadata = { title: "Admin" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await requireAdminUser("/admin");
  const database = await getDatabase();
  const users = await database
    .collection("user")
    .find(
      {},
      {
        projection: {
          name: 1,
          email: 1,
          role: 1,
          banned: 1,
          createdAt: 1,
        },
      },
    )
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
  const lastActiveSessions = await database
    .collection("session")
    .aggregate([
      { $match: { userId: { $in: users.map((user) => user._id) } } },
      { $group: { _id: "$userId", lastActive: { $max: "$updatedAt" } } },
    ])
    .toArray();
  const lastActiveByUser = new Map(
    lastActiveSessions.map(({ _id, lastActive }) => [
      _id.toString(),
      lastActive,
    ]),
  );

  return (
    <>
      <PageHeading
        breadcrumb="Admin"
        title="Admin"
        description="Manage users and review provider update performance."
      />
      <main className="mx-auto max-w-[1440px] px-4 pb-10 sm:px-6 lg:px-8">
        <AdminSectionNavigation current="users" />
        <AdminUsersTable
          currentUserId={session.user.id}
          users={users.map((user) => ({
            id: user._id.toString(),
            name: user.name ?? "",
            email: user.email,
            role: roleForUser(user),
            banned: Boolean(user.banned),
            createdAt: user.createdAt?.toISOString() ?? null,
            lastActive:
              lastActiveByUser.get(user._id.toString())?.toISOString() ?? null,
          }))}
        />
      </main>
    </>
  );
}
