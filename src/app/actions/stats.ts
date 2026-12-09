'use server';

import { adminDb } from '@/lib/firebaseAdmin';
import { requireAdmin } from '@/lib/adminAuth';
import { loadAdminVenues } from '@/lib/adminData';
import type { Venue } from '@/types/venue';

interface BookingStats {
    totalTents: number;
    totalChairs: number;
    totalTables: number;
}

export async function getBookingStats(): Promise<{ success: boolean; stats: BookingStats; venues: Venue[] }> {
    // Server actions are public endpoints: check the session here, not only on the page.
    // Outside the try/catch so an unauthorised call throws instead of returning zeros.
    await requireAdmin();

    let totalTents = 0;
    let totalChairs = 0;
    let totalTables = 0;
    const allVenues: Venue[] = [];

    try {
        // Public stations joined on the server with holds and bookings (src/lib/adminData.ts).
        // Admin-only data: sent to the authenticated dashboard, never stored publicly.
        for (const venue of await loadAdminVenues(adminDb())) {
            allVenues.push(venue);
            const stations = venue.stations || [];

            stations.forEach((station) => {
                if (station.status === 'booked' && station.bookedBy) {
                    // Count Tent
                    totalTents += 1;

                    // Count Rentals
                    const rentals = station.bookedBy.rentals;
                    if (rentals) {
                        totalChairs += (rentals.chairs || 0);
                        totalTables += (rentals.tables || 0);
                    }
                }
            });
        }

        return {
            success: true,
            stats: {
                totalTents,
                totalChairs,
                totalTables
            },
            venues: allVenues
        };

    } catch (error) {
        console.error("Error fetching booking stats:", error instanceof Error ? error.message : error);
        // Return zeros on error to avoid breaking the UI
        return {
            success: false,
            stats: {
                totalTents: 0,
                totalChairs: 0,
                totalTables: 0
            },
            venues: []
        };
    }
}
