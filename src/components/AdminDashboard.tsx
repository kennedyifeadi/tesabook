'use client';

import { useMemo, useState } from 'react';
import { ExtrasOrder, Venue } from '@/types/venue';
import {
    Tent,
    Armchair,
    LayoutGrid,
    ChevronDown,
    ChevronUp,
    User,
    Mail,
    Phone,
    Hash,
    CreditCard,
    Calendar,
    X,
    Download,
    Wallet,
    MapPin
} from 'lucide-react';
import { CHAIR_PRICE_PER_DOZEN, TABLE_PRICE } from '@/utils/pricing';
import {
    Booking,
    buildBookingsCsv,
    groupBookings,
    summarizeBookings,
    tentKeyOf,
    venueKeyOf
} from '@/utils/bookingSummary';

interface Stats {
    totalTents: number;
    totalChairs: number;
    totalTables: number;
}

interface AdminDashboardProps {
    /** Kept for compatibility with the admin page; totals are computed from `venues` instead. */
    stats?: Stats;
    venues: Venue[];
    /** Paid chairs-and-tables orders (no tent). */
    extrasOrders?: ExtrasOrder[];
}

export default function AdminDashboard({ venues, extrasOrders = [] }: AdminDashboardProps) {
    const [expandedVenueId, setExpandedVenueId] = useState<string | null>(null);
    const [selected, setSelected] = useState<{ booking: Booking; tentKey: string } | null>(null);

    // Group booked stations by payment reference so rentals and logistics count once per booking.
    const bookings = useMemo(() => groupBookings(venues), [venues]);
    const totals = useMemo(() => summarizeBookings(bookings, extrasOrders), [bookings, extrasOrders]);
    const bookingByTent = useMemo(() => {
        const map = new Map<string, Booking>();
        for (const booking of bookings) {
            for (const tent of booking.tents) map.set(tentKeyOf(tent.venueKey, tent.station.id), booking);
        }
        return map;
    }, [bookings]);

    const toggleVenue = (id: string) => {
        setExpandedVenueId(expandedVenueId === id ? null : id);
    };

    const formatDate = (timestamp?: number) => {
        if (!timestamp) return 'N/A';
        return new Date(timestamp).toLocaleString('en-NG', {
            dateStyle: 'medium',
            timeStyle: 'short'
        });
    };

    const formatCurrency = (amount?: number) => {
        return new Intl.NumberFormat('en-NG', {
            style: 'currency',
            currency: 'NGN'
        }).format(amount || 0);
    };

    const handleExportCSV = () => {
        const csvContent = buildBookingsCsv(bookings, ts => (ts ? new Date(ts).toLocaleString('en-NG') : 'N/A'), extrasOrders);
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", "tesa_induction_bookings.csv");
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    const statCards = [
        {
            label: 'Total Tents Booked',
            value: totals.tents.toLocaleString(),
            note: `${totals.bookings} booking${totals.bookings === 1 ? '' : 's'}${totals.reservedTents > 0 ? `, incl. ${totals.reservedTents} reserved (not paid)` : ''}`,
            Icon: Tent
        },
        { label: 'Extra Chairs', value: totals.chairs.toLocaleString(), note: 'dozens, all orders', Icon: Armchair },
        { label: 'Extra Tables', value: totals.tables.toLocaleString(), note: 'units, all orders', Icon: LayoutGrid },
        {
            label: 'Total Revenue',
            value: formatCurrency(totals.revenue),
            note: totals.extrasOrders > 0
                ? `incl. ${totals.extrasOrders} chairs and tables order${totals.extrasOrders === 1 ? '' : 's'}`
                : 'tents + rentals + fees',
            Icon: Wallet
        },
    ];

    const selectedBooking = selected?.booking;
    const selectedTent = selectedBooking?.tents.find(t => tentKeyOf(t.venueKey, t.station.id) === selected?.tentKey);
    const selectedPerson = selectedTent?.station.bookedBy ?? selectedBooking?.bookedBy;

    return (
        <div className="space-y-8">
            {/* Export Button Row */}
            <div className="flex justify-end">
                 <button
                    onClick={handleExportCSV}
                    className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white font-medium rounded-lg hover:bg-emerald-700 transition shadow-sm"
                >
                    <Download className="w-4 h-4" />
                    Export to CSV
                </button>
            </div>

            {/* Top Section: Stats Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                {statCards.map(({ label, value, note, Icon }) => (
                    <div key={label} className="bg-white p-6 rounded-2xl shadow-sm border border-slate-100 flex items-center space-x-4">
                        <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
                            <Icon className="w-8 h-8" />
                        </div>
                        <div className="min-w-0">
                            <p className="text-slate-500 text-sm font-medium">{label}</p>
                            <h3 className="text-2xl font-bold text-slate-900 tabular-nums truncate">{value}</h3>
                            <p className="text-xs text-slate-400">{note}</p>
                        </div>
                    </div>
                ))}
            </div>

            {/* Middle Section: Venues List */}
            <div className="space-y-4">
                <h2 className="text-xl font-bold text-slate-900">Venue Bookings</h2>
                {venues.map((venue) => {
                    const venueId = venueKeyOf(venue);
                    return (
                        <div key={venueId} className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
                            <button
                                onClick={() => toggleVenue(venueId)}
                                className="w-full px-6 py-4 flex justify-between items-center hover:bg-slate-50 transition"
                            >
                                <span className="font-semibold text-lg text-slate-800">{venue.name}</span>
                                {expandedVenueId === venueId ? (
                                    <ChevronUp className="w-5 h-5 text-slate-400" />
                                ) : (
                                    <ChevronDown className="w-5 h-5 text-slate-400" />
                                )}
                            </button>

                            {expandedVenueId === venueId && (
                                <div className="border-t border-slate-100">
                                    {venue.stations && venue.stations.length > 0 ? (
                                        <div className="divide-y divide-slate-50">
                                            {venue.stations.map((station) => {
                                                const tentKey = tentKeyOf(venueId, station.id);
                                                const booking = station.status === 'booked' ? bookingByTent.get(tentKey) : undefined;
                                                const isBooked = !!booking;
                                                return (
                                                    <div
                                                        key={station.id}
                                                        onClick={() => booking && setSelected({ booking, tentKey })}
                                                        className={`px-6 py-3 flex justify-between items-center transition ${
                                                            isBooked 
                                                                ? 'cursor-pointer hover:bg-indigo-50/50' 
                                                                : 'opacity-50 bg-slate-50 cursor-not-allowed'
                                                        }`}
                                                    >
                                                        <div className="flex items-center space-x-3">
                                                            <div className={`w-2 h-2 rounded-full ${isBooked ? 'bg-indigo-500' : 'bg-slate-300'}`} />
                                                            <span className={`font-medium ${isBooked ? 'text-slate-900' : 'text-slate-500'}`}>
                                                                Tent {station.id}
                                                            </span>
                                                        </div>
                                                        <span className={`text-sm ${isBooked ? 'text-indigo-600 font-medium' : 'text-slate-400'}`}>
                                                            {isBooked && station.bookedBy
                                                                ? `${station.bookedBy.name}${station.bookedBy.reserved ? ' (reserved, not paid)' : ''}`
                                                                : 'Available'}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="p-6 text-center text-slate-400">No stations found for this venue.</div>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Chairs-and-tables orders: no tent, so not in any venue list above */}
            <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-4">
                    <h2 className="text-xl font-bold text-slate-900">Chairs and Tables Orders</h2>
                    <span className="text-sm text-slate-500 tabular-nums">
                        {extrasOrders.length} paid order{extrasOrders.length === 1 ? '' : 's'}
                    </span>
                </div>
                {extrasOrders.length === 0 ? (
                    <div className="bg-white rounded-xl border border-slate-100 p-6 text-center text-slate-400">
                        No chairs and tables orders yet.
                    </div>
                ) : (
                    <ul className="bg-white rounded-xl shadow-sm border border-slate-100 divide-y divide-slate-100 overflow-hidden">
                        {extrasOrders.map(order => (
                            <li key={order.paymentReference} className="px-6 py-4 grid gap-3 md:grid-cols-[1.2fr_1fr_auto] md:items-start">
                                <div className="min-w-0 space-y-1">
                                    <p className="font-semibold text-slate-900">
                                        {order.name}
                                        <span className="font-normal text-slate-500"> · {order.tentName}</span>
                                    </p>
                                    <p className="flex items-center gap-1.5 text-sm text-slate-600">
                                        <MapPin className="w-4 h-4 text-slate-400 shrink-0" aria-hidden />
                                        {order.linkedTents.join(' · ') || 'No tent found'}
                                    </p>
                                    <p className="text-sm text-slate-700">
                                        {order.chairs} dozen chairs · {order.tables} table{order.tables === 1 ? '' : 's'}
                                    </p>
                                </div>
                                <div className="min-w-0 space-y-1 text-sm">
                                    <a href={`tel:${order.phone}`} className="flex items-center gap-2 text-indigo-700 hover:underline">
                                        <Phone className="w-4 h-4 shrink-0 text-slate-400" aria-hidden />
                                        {order.phone}
                                    </a>
                                    <a href={`mailto:${order.email}`} className="flex items-center gap-2 text-indigo-700 hover:underline break-all">
                                        <Mail className="w-4 h-4 shrink-0 text-slate-400" aria-hidden />
                                        {order.email}
                                    </a>
                                    <p className="flex items-center gap-2 text-slate-700">
                                        <Hash className="w-4 h-4 shrink-0 text-slate-400" aria-hidden />
                                        {order.matricNumber}{order.department ? ` · ${order.department}` : ''}
                                    </p>
                                </div>
                                <div className="md:text-right space-y-1">
                                    <p className="font-bold text-green-600 tabular-nums">{formatCurrency(order.total)}</p>
                                    <p className="text-xs text-slate-400">{formatDate(order.paidAt)}</p>
                                    <p className="text-xs text-slate-400 font-mono break-all">{order.paymentReference}</p>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {/* Bottom Section: Booking Details Modal */}
            {selectedBooking && selectedPerson && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
                        {/* Modal Header */}
                        <div className="bg-indigo-600 px-6 py-4 flex justify-between items-center shrink-0">
                            <h3 className="text-white font-bold text-lg flex items-center gap-2">
                                <Tent className="w-5 h-5" />
                                Booking Details
                            </h3>
                            <button 
                                onClick={() => setSelected(null)}
                                className="text-indigo-100 hover:text-white transition"
                            >
                                <X className="w-6 h-6" />
                            </button>
                        </div>

                        <div className="p-6 overflow-y-auto">
                            {/* Grid Layout for Details */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                
                                {/* Column 1: Student & Tent Info */}
                                <div className="space-y-6">
                                    <div className="space-y-4">
                                        <h4 className="text-xs font-bold text-indigo-500 uppercase tracking-wider border-b border-indigo-100 pb-2">Student Information</h4>
                                        
                                        <div className="space-y-3">
                                            <div className="flex items-start space-x-3">
                                                <User className="w-5 h-5 text-slate-400 mt-0.5" />
                                                <div>
                                                    <p className="text-sm text-slate-500">Full Name</p>
                                                    <p className="font-medium text-slate-900">{selectedPerson.name}</p>
                                                </div>
                                            </div>
                                            <div className="flex items-start space-x-3">
                                                <Hash className="w-5 h-5 text-slate-400 mt-0.5" />
                                                <div>
                                                    <p className="text-sm text-slate-500">Matric Number</p>
                                                    <p className="font-medium text-slate-900">{selectedPerson.matricNumber}</p>
                                                </div>
                                            </div>
                                            <div className="flex items-start space-x-3">
                                                <Mail className="w-5 h-5 text-slate-400 mt-0.5" />
                                                <div>
                                                    <p className="text-sm text-slate-500">Email</p>
                                                    <p className="font-medium text-slate-900 truncate max-w-[200px]">{selectedPerson.email}</p>
                                                </div>
                                            </div>
                                            <div className="flex items-start space-x-3">
                                                <Phone className="w-5 h-5 text-slate-400 mt-0.5" />
                                                <div>
                                                    <p className="text-sm text-slate-500">Phone</p>
                                                    <p className="font-medium text-slate-900">{selectedPerson.phone}</p>
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <h4 className="text-xs font-bold text-indigo-500 uppercase tracking-wider border-b border-indigo-100 pb-2">
                                            Tents in this Booking ({selectedBooking.tents.length})
                                        </h4>
                                        <div className="space-y-2">
                                            {selectedBooking.tents.map((tent) => {
                                                const tentKey = tentKeyOf(tent.venueKey, tent.station.id);
                                                const isSelected = tentKey === selected?.tentKey;
                                                return (
                                                    <div
                                                        key={tentKey}
                                                        className={`p-3 rounded-lg space-y-1 ${isSelected ? 'bg-indigo-50 ring-1 ring-indigo-200' : 'bg-slate-50'}`}
                                                    >
                                                        <div className="flex justify-between">
                                                            <span className="text-slate-500 text-sm">{tent.venueName}</span>
                                                            <span className="font-medium text-slate-900">#{tent.station.id}</span>
                                                        </div>
                                                        <div className="flex justify-between gap-2">
                                                            <span className="text-slate-500 text-sm">Tent Name</span>
                                                            <span className="font-medium text-slate-900 text-right">{tent.station.bookedBy?.tentName || '—'}</span>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>

                                {/* Column 2: Financials & Rentals */}
                                <div className="space-y-6">
                                    <div className="space-y-4">
                                        <h4 className="text-xs font-bold text-indigo-500 uppercase tracking-wider border-b border-indigo-100 pb-2">Rentals (whole booking)</h4>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="bg-indigo-50 p-4 rounded-lg text-center">
                                                <Armchair className="w-6 h-6 text-indigo-600 mx-auto mb-2" />
                                                <p className="text-2xl font-bold text-indigo-900">{selectedBooking.chairs}</p>
                                                <p className="text-xs text-indigo-600 font-medium">Chairs (dozens)</p>
                                            </div>
                                            <div className="bg-indigo-50 p-4 rounded-lg text-center">
                                                <LayoutGrid className="w-6 h-6 text-indigo-600 mx-auto mb-2" />
                                                <p className="text-2xl font-bold text-indigo-900">{selectedBooking.tables}</p>
                                                <p className="text-xs text-indigo-600 font-medium">Extra Tables</p>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <h4 className="text-xs font-bold text-indigo-500 uppercase tracking-wider border-b border-indigo-100 pb-2">Values & Payment</h4>
                                        {selectedBooking.reserved && (
                                            <p className="text-sm text-amber-900 bg-amber-50 rounded-lg px-3 py-2">
                                                Reserved by TESA. Not paid yet.
                                            </p>
                                        )}
                                        <div className="space-y-3">
                                            <div className="flex justify-between text-sm">
                                                <span className="text-slate-500">
                                                    Tents ({selectedBooking.tents.length})
                                                </span>
                                                <span className="font-medium">{formatCurrency(selectedBooking.tentTotal)}</span>
                                            </div>
                                            <div className="flex justify-between text-sm">
                                                <span className="text-slate-500">
                                                    Rentals ({selectedBooking.chairs} × {formatCurrency(CHAIR_PRICE_PER_DOZEN)} + {selectedBooking.tables} × {formatCurrency(TABLE_PRICE)})
                                                </span>
                                                <span className="font-medium">{formatCurrency(selectedBooking.rentalTotal)}</span>
                                            </div>
                                            <div className="flex justify-between text-sm">
                                                <span className="text-slate-500">
                                                    {selectedBooking.cleaningFee > 0 ? 'Logistics and placement' : 'Logistics and cleaning'} ({selectedBooking.cleaningFee > 0 ? 'per tent' : 'once per booking'})
                                                </span>
                                                <span className="font-medium">{formatCurrency(selectedBooking.logisticsFee)}</span>
                                            </div>
                                            {selectedBooking.cleaningFee > 0 && (
                                                <div className="flex justify-between text-sm">
                                                    <span className="text-slate-500">Cleaning (per tent)</span>
                                                    <span className="font-medium">{formatCurrency(selectedBooking.cleaningFee)}</span>
                                                </div>
                                            )}
                                            <div className="border-t border-slate-200 pt-2 flex justify-between items-center">
                                                <span className="font-bold text-slate-900">Booking Total</span>
                                                <span className="font-bold text-xl text-green-600">
                                                    {formatCurrency(selectedBooking.total)}
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-2 pt-2">
                                        <div className="flex items-center space-x-2 text-xs text-slate-400">
                                            <CreditCard className="w-3 h-3" />
                                            <span className="font-mono">{selectedBooking.paymentReference || 'No Ref'}</span>
                                        </div>
                                        <div className="flex items-center space-x-2 text-xs text-slate-400">
                                            <Calendar className="w-3 h-3" />
                                            <span>Booked {formatDate(selectedBooking.bookedAt)}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="bg-slate-50 px-6 py-4 flex justify-end shrink-0">
                            <button
                                onClick={() => setSelected(null)}
                                className="px-4 py-2 bg-white border border-slate-300 rounded-lg text-slate-700 font-medium hover:bg-slate-50 transition"
                            >
                                Close Details
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
