'use client';

import { useActionState } from 'react';
import { login, type LoginState } from '@/app/admin/actions';

const initialState: LoginState = { error: null };

export default function LoginForm({ next }: { next: string }) {
    const [state, formAction, pending] = useActionState(login, initialState);

    return (
        <form action={formAction} className="space-y-4">
            <input type="hidden" name="next" value={next} />
            <div>
                <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1">
                    Password
                </label>
                <input
                    id="password"
                    name="password"
                    type="password"
                    required
                    autoFocus
                    autoComplete="current-password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
            </div>
            {state.error && (
                <p role="alert" className="text-sm text-rose-600">{state.error}</p>
            )}
            <button
                type="submit"
                disabled={pending}
                className="w-full rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
            >
                {pending ? 'Checking…' : 'Log in'}
            </button>
        </form>
    );
}
