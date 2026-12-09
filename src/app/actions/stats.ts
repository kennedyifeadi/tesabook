'use server';

import { db } from '@/lib/firebase';
import { requireAdmin } from '@/lib/adminAuth';
import { collection, getDocs } from 'firebase/firestore';
import { Venue } from '@/types/venue';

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
        const sectionsRef = collection(db, 'sections');
        const snapshot = await getDocs(sectionsRef);

        snapshot.docs.forEach((doc) => {
            const venue = doc.data() as Venue;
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
        });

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
        console.error("Error fetching booking stats:", error);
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
