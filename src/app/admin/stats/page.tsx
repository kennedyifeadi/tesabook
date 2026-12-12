import { Suspense } from 'react';
import { LogOut } from 'lucide-react';
import { getBookingStats } from '@/app/actions/stats';
import { logout } from '@/app/admin/actions';
import AdminDashboard from '@/components/AdminDashboard';
import AttentionPanel from '@/components/AttentionPanel';
import RefreshButton from '@/components/RefreshButton';
import { requireAdminPage } from '@/lib/adminAuth';

export default async function StatsPage() {
    await requireAdminPage();

    const { stats, venues, extrasOrders, attention } = await getBookingStats();

    return (
        <div className="min-h-screen bg-gray-50 p-8 pt-10">
            <div className="max-w-6xl mx-auto space-y-8">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold text-slate-900">Admin Dashboard</h1>
                        <p className="text-slate-500 mt-1">Live overview of TESA specific bookings</p>
                    </div>
                    <div className="flex items-center gap-3">
                        <RefreshButton />
                        <form action={logout}>
                            <button
                                type="submit"
                                className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 font-medium rounded-lg hover:bg-slate-50 hover:border-slate-300 transition-all shadow-sm"
                            >
                                <LogOut className="w-4 h-4" />
                                Log out
                            </button>
                        </form>
                    </div>
                </div>

                <AttentionPanel items={attention} />

                <Suspense fallback={<div className="text-center py-20 text-slate-500">Loading stats...</div>}>
                    <AdminDashboard stats={stats} venues={venues} extrasOrders={extrasOrders} />
                </Suspense>

                <div className="mt-12 text-center text-sm text-gray-400 pb-10">
                    <p>Metrics fetched directly from live database.</p>
                </div>
            </div>
        </div>
    );
}
