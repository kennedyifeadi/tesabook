'use client';

import { useState } from "react";
import SiteNav from "@/components/SiteNav";
import SectionCard from "@/components/SectionCard";
import StationGrid from "@/components/StationGrid";
import { useRealTimeSections } from "@/hooks/useRealTimeSections";
import { Toaster, toast } from "sonner";
import BookingModal from "@/components/BookingModal";
import { Venue } from "@/types/venue";
import { IS_BOOKING_CLOSED } from "@/utils/constants";
import { TENT_FEES, TENT_PRICE } from "@/utils/pricing";

export default function BookPage() {
  const { sections, loading, error } = useRealTimeSections();
  const [selectedVenue, setSelectedVenue] = useState<Venue | null>(null);
  const [selectedStations, setSelectedStations] = useState<string[]>([]);
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [isExtrasOpen, setIsExtrasOpen] = useState(false);

  const handleToggleSelect = (stationId: string, venueSlug: string) => {
    const fullId = `${venueSlug}::${stationId}`;
    if (selectedStations.includes(fullId)) {
      setSelectedStations(prev => prev.filter(id => id !== fullId));
    } else {
      // One tent per booking: logistics and cleaning are paid per tent.
      if (selectedStations.length > 0) {
        toast.info("You book one tent at a time (up to 3). We switched your pick to this tent.");
      }
      setSelectedStations([fullId]);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      <Toaster position="top-center" richColors />
      <SiteNav />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-[104px]">
        <header className="mb-8">
          <h1 className="text-3xl font-bold text-slate-900">Select a Section</h1>
          <p className="text-slate-500 mt-2">Choose a venue to view available tents.</p>
        </header>

        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 p-4 rounded-xl mb-8">
            Error loading venues: {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 animate-pulse">
            {[1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="h-40 bg-slate-200 rounded-xl"></div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {sections.map(venue => (
              <SectionCard
                key={venue.id}
                venue={venue}
                onClick={() => setSelectedVenue(venue)}
              />
            ))}
          </div>
        )}

        {!loading && sections.length > 0 && (
          <section aria-labelledby="extras-heading" className="mt-10 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center gap-5 sm:justify-between">
            <div className="max-w-xl">
              <h2 id="extras-heading" className="text-lg font-bold text-slate-900">Need more chairs or tables?</h2>
              <p className="text-slate-600 mt-1 text-sm leading-relaxed">
                Already booked and paid for your tent? Order more chairs and tables with the matric number you booked it with.
                We bring them to your tent, and you pay only for the chairs and tables.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsExtrasOpen(true)}
              className="shrink-0 bg-indigo-600 hover:bg-indigo-700 active:scale-[0.98] text-white px-5 py-3 rounded-xl font-semibold text-sm transition"
            >
              Buy more chairs and tables
            </button>
          </section>
        )}
      </main>

      {/* Modal */}
      {selectedVenue && (
        <StationGrid
          venue={selectedVenue}
          selectedStations={selectedStations
            .filter(id => id.startsWith(`${selectedVenue.id}::`))
            .map(id => id.split('::')[1])
          }
          onToggleSelect={(stationId) => handleToggleSelect(stationId, selectedVenue.id!)}
          onClose={() => setSelectedVenue(null)}
        />
      )}

      {/* Floating Action */}
      {selectedStations.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-indigo-900 text-white px-6 py-3 rounded-full hover:scale-105 transition shadow-lg flex items-center gap-4 z-40">
          <span className="font-medium">
            1 tent (₦{TENT_PRICE.toLocaleString()} + ₦{TENT_FEES.toLocaleString()} logistics, placement and cleaning)
          </span>
          <button
            onClick={() => setIsBookingModalOpen(true)}
            className="bg-indigo-600 hover:bg-indigo-500 px-4 py-1.5 rounded-full text-xs font-bold transition"
          >
            Proceed to Book
          </button>
        </div>
      )}

      {isBookingModalOpen && (
        <BookingModal
          selectedStations={selectedStations}
          onClose={() => setIsBookingModalOpen(false)}
        />
      )}

      {isExtrasOpen && (
        <BookingModal
          mode="extras"
          onClose={() => setIsExtrasOpen(false)}
        />
      )}

      {IS_BOOKING_CLOSED && (
        <div className="fixed inset-0 z-[9999] bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 select-none touch-none">
          <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-md w-full text-center border border-slate-200 animate-in fade-in zoom-in-95 duration-300">
            <div className="w-20 h-20 bg-rose-50 rounded-full flex items-center justify-center mx-auto mb-6">
              <svg className="w-10 h-10 text-rose-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 0h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-slate-900 mb-3">Booking is Closed</h2>
            <p className="text-slate-600 mb-8 leading-relaxed">
              The priority booking period has officially ended. You can no longer book new tents.
            </p>
            <div className="bg-slate-50 rounded-2xl p-4 text-sm font-medium text-slate-500">
              Thank you for choosing TESA.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
