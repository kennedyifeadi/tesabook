import Link from "next/link";
import SeederButton from "@/components/SeederButton";
import { requireAdminPage } from "@/lib/adminAuth";

export default async function SeedPage() {
    await requireAdminPage();

    return (
        <div className="min-h-screen flex items-center justify-center flex-col gap-6 bg-slate-50">
            <div className="bg-white p-8 rounded-xl shadow-sm border border-slate-200 text-center max-w-md w-full">
                <h1 className="text-2xl font-bold text-slate-900 mb-2">Database Seeder</h1>
                <p className="text-slate-500 mb-2">Overwrites every venue in the Firestore <code className="bg-slate-100 px-1 py-0.5 rounded text-slate-700">sections</code> collection with the default venue data.</p>
                <p className="text-rose-600 font-medium mb-6">This erases every booking. It cannot be undone.</p>
                <SeederButton />
            </div>
            <Link href="/admin/stats" className="text-sm text-slate-500 hover:text-slate-700">Back to the dashboard</Link>
        </div>
    );
}
