import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { hasAdminSession, safePostLoginPath } from '@/lib/adminAuth';
import LoginForm from './LoginForm';

export const metadata: Metadata = {
    title: 'Admin login',
    robots: { index: false, follow: false },
};

interface PageProps {
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function AdminLoginPage({ searchParams }: PageProps) {
    const sp = await searchParams;
    const next = safePostLoginPath(sp?.next);

    if (await hasAdminSession()) {
        redirect(next);
    }

    return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
            <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
                <h1 className="mb-1 text-2xl font-bold text-slate-900">Admin login</h1>
                <p className="mb-6 text-sm text-slate-500">TESA booking administration</p>
                <LoginForm next={next} />
            </div>
        </div>
    );
}
