'use server';

import { redirect } from 'next/navigation';
import {
    ADMIN_LOGIN_PATH,
    checkAdminPassword,
    endAdminSession,
    isAdminAuthConfigured,
    safePostLoginPath,
    startAdminSession,
} from '@/lib/adminAuth';

export interface LoginState {
    error: string | null;
}

// Friction against password guessing. Not a rate limiter: it only slows each wrong attempt.
const WRONG_PASSWORD_DELAY_MS = 1500;

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
    if (!isAdminAuthConfigured()) {
        return { error: 'Admin login is not configured on the server.' };
    }

    const password = formData.get('password');
    if (typeof password !== 'string' || password.length === 0 || password.length > 256
        || !checkAdminPassword(password)) {
        await new Promise((resolve) => setTimeout(resolve, WRONG_PASSWORD_DELAY_MS));
        return { error: 'Wrong password.' };
    }

    await startAdminSession();
    redirect(safePostLoginPath(formData.get('next')));
}

export async function logout(): Promise<void> {
    await endAdminSession();
    redirect(ADMIN_LOGIN_PATH);
}
