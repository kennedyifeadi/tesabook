'use client';

import { useState } from 'react';
import { initiateBooking, initiateExtrasOrder } from '@/actions/payment';
import { toast } from 'sonner';
import { IS_BOOKING_CLOSED } from '@/utils/constants';
import {
    CHAIR_PRICE_PER_DOZEN,
    CLEANING_FEE,
    LOGISTICS_FEE,
    TABLE_PRICE,
    TENT_FEES,
    TENT_PRICE,
} from '@/utils/pricing';

type BookingModalProps =
    | {
        /** A tent booking: the tent picked, with optional chairs and tables. */
        mode?: 'tents';
        selectedStations: string[];
        onClose: () => void;
    }
    | {
        /** More chairs and tables, tied to the matric number a tent was booked with. */
        mode: 'extras';
        onClose: () => void;
    };

const MAX_EXTRAS = 20; // the server refuses more (src/lib/paymentLogic.ts)

const naira = (n: number) => `₦${n.toLocaleString()}`;
const inputClass = "w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition";

function Counter({ label, price, unit, value, onChange }: {
    label: string;
    price: number;
    unit: string;
    value: number;
    onChange: (n: number) => void;
}) {
    return (
        <div className="flex justify-between items-center">
            <div>
                <p className="text-sm font-medium text-slate-700">{label}</p>
                <p className="text-xs text-slate-500">{naira(price)} / {unit}</p>
            </div>
            <div className="flex items-center space-x-3">
                <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} onClick={() => onChange(Math.max(0, value - 1))} className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 hover:bg-slate-200 transition">-</button>
                <span className="text-sm font-semibold w-6 text-center tabular-nums">{value}</span>
                <button type="button" aria-label={`More ${label.toLowerCase()}`} onClick={() => onChange(Math.min(MAX_EXTRAS, value + 1))} className="w-8 h-8 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600 hover:bg-indigo-100 transition">+</button>
            </div>
        </div>
    );
}

export default function BookingModal(props: BookingModalProps) {
    const { onClose } = props;
    const isExtras = props.mode === 'extras';
    const tentCount = props.mode === 'extras' ? 0 : props.selectedStations.length;

    const [loading, setLoading] = useState(false);
    const [chairCount, setChairCount] = useState(0);
    const [tableCount, setTableCount] = useState(0);

    const seatTotal = tentCount * TENT_PRICE;
    const extrasTotal = (chairCount * CHAIR_PRICE_PER_DOZEN) + (tableCount * TABLE_PRICE);
    // Logistics and cleaning are per tent; a chairs-and-tables order pays neither.
    const totalAmount = seatTotal + tentCount * TENT_FEES + extrasTotal;
    // A chairs-and-tables order needs at least one of either.
    const nothingToBuy = isExtras && chairCount === 0 && tableCount === 0;

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();

        if (IS_BOOKING_CLOSED) {
            toast.error("Booking time has expired!");
            return;
        }
        if (nothingToBuy) {
            toast.error("Add at least one dozen chairs or one table.");
            return;
        }

        setLoading(true);

        const formData = new FormData(e.currentTarget);
        const result = props.mode === 'extras'
            ? await initiateExtrasOrder(formData)
            : await initiateBooking(formData, props.selectedStations);

        if (result.success && result.paymentUrl) {
            toast.success("Redirecting to payment...");
            window.location.href = result.paymentUrl;
        } else {
            toast.error(result.error || "Something went wrong. Please try again.", { duration: 8000 });
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="booking-modal-title" className="bg-white rounded-2xl w-full max-w-md shadow-2xl p-6 animate-in fade-in zoom-in-95 duration-200 h-[90vh] overflow-y-auto">
                <div className="flex justify-between items-center mb-6">
                    <h2 id="booking-modal-title" className="text-xl font-bold text-slate-900">
                        {isExtras ? 'Buy More Chairs and Tables' : 'Complete Booking'}
                    </h2>
                    <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
                        <span className="sr-only">Close</span>
                        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {isExtras && (
                    <p className="text-sm text-slate-600 mb-4">
                        For a tent you have already booked and paid for. Use the matric number you booked it with: we add
                        these to that booking and bring them to your tent. You pay only for the chairs and tables.
                    </p>
                )}

                <div className="bg-indigo-50 p-4 rounded-xl mb-6 space-y-2">
                    {!isExtras && (
                        <>
                            <div className="flex justify-between text-sm text-indigo-700">
                                <span>Tent:</span>
                                <span className="font-semibold">{naira(seatTotal)}</span>
                            </div>
                            <div className="flex justify-between text-sm text-indigo-700">
                                <span>Logistics and placement:</span>
                                <span className="font-semibold">{naira(tentCount * LOGISTICS_FEE)}</span>
                            </div>
                            <div className="flex justify-between text-sm text-indigo-700">
                                <span>Cleaning:</span>
                                <span className="font-semibold">{naira(tentCount * CLEANING_FEE)}</span>
                            </div>
                        </>
                    )}
                    {(isExtras || extrasTotal > 0) && (
                        <div className="flex justify-between text-sm text-indigo-700">
                            <span>Chairs and tables:</span>
                            <span className="font-semibold">{naira(extrasTotal)}</span>
                        </div>
                    )}
                    <div className="border-t border-indigo-200 my-2 pt-2 flex justify-between text-base font-bold text-indigo-900">
                        <span>Total to Pay:</span>
                        <span>{naira(totalAmount)}</span>
                    </div>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <input type="hidden" name="chairs" value={chairCount} />
                    <input type="hidden" name="tables" value={tableCount} />

                    {isExtras && (
                        <div>
                            <label htmlFor="matricNumber" className="block text-sm font-medium text-slate-700 mb-1">
                                Matric Number You Booked Your Tent With
                            </label>
                            <input id="matricNumber" name="matricNumber" required type="text" placeholder="e.g. 1904080..." className={inputClass} />
                            <p className="text-xs text-slate-500 mt-1">The chairs and tables are added to that booking.</p>
                        </div>
                    )}

                    {/* Chairs and tables */}
                    <div className="border-b border-slate-100 pb-4 mb-4">
                        <h3 className="text-sm font-semibold text-slate-900 mb-3">
                            {isExtras ? 'Chairs and Tables' : 'Add Chairs and Tables (Optional)'}
                        </h3>
                        <div className="space-y-3">
                            <Counter label="Chairs (Per Dozen)" price={CHAIR_PRICE_PER_DOZEN} unit="dozen" value={chairCount} onChange={setChairCount} />
                            <Counter label="Tables (Per Unit)" price={TABLE_PRICE} unit="unit" value={tableCount} onChange={setTableCount} />
                        </div>
                        {!isExtras && (
                            <p className="text-xs text-slate-500 mt-3">
                                Need more later? Order them with your matric number and pay only for the chairs and tables.
                            </p>
                        )}
                    </div>

                    <div>
                        <label htmlFor="tentName" className="block text-sm font-medium text-slate-700 mb-1">
                            {isExtras ? 'Name of Your Tent' : 'Preferred Name of Tent'}
                        </label>
                        <input id="tentName" name="tentName" required type="text" placeholder="e.g. The Johnson Family" className={inputClass} />
                    </div>
                    {!isExtras && (
                        <div>
                            <label htmlFor="matricNumber" className="block text-sm font-medium text-slate-700 mb-1">Matric Number</label>
                            <input id="matricNumber" name="matricNumber" required type="text" placeholder="e.g. 1904080..." className={inputClass} />
                        </div>
                    )}
                    <div>
                        <label htmlFor="name" className="block text-sm font-medium text-slate-700 mb-1">Full Name</label>
                        <input id="name" name="name" required type="text" className={inputClass} />
                    </div>
                    <div>
                        <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1">Email Address</label>
                        <input id="email" name="email" required type="email" className={inputClass} />
                    </div>
                    <div>
                        <label htmlFor="phone" className="block text-sm font-medium text-slate-700 mb-1">Phone Number</label>
                        <input id="phone" name="phone" required type="tel" inputMode="tel" pattern="\+?[0-9 \-]{10,20}" title="Phone number, digits only" className={inputClass} />
                    </div>
                    {!isExtras && (
                        <div>
                            <label htmlFor="department" className="block text-sm font-medium text-slate-700 mb-1">Department</label>
                            <input id="department" name="department" required type="text" className={inputClass} />
                        </div>
                    )}

                    <button
                        type="submit"
                        disabled={loading || IS_BOOKING_CLOSED || nothingToBuy}
                        className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold hover:bg-indigo-700 transition disabled:opacity-50 mt-4 flex justify-center"
                    >
                        {IS_BOOKING_CLOSED
                            ? 'Booking Closed'
                            : loading
                                ? 'Processing...'
                                : nothingToBuy
                                    ? 'Add chairs or tables'
                                    : `Pay ${naira(totalAmount)}`}
                    </button>
                </form>
            </div>
        </div>
    );
}
