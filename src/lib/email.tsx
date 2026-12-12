import { Resend } from 'resend';
import BookingReceipt from '@/emails/BookingReceipt';

const resend = new Resend(process.env.RESEND_API_KEY);

const FROM = () => process.env.EMAIL_FROM || 'TESA Convocation <bookings@tesaui.org>';

type SendResult = { success: true } | { success: false; error: unknown };

interface ReceiptData {
    email: string;
    name: string;
    bookingDetails: string[];
    transactionRef: string;
    amount: number;
    date: string;
    chairs?: number;
    tables?: number;
    baseFee?: number;
    logisticsFee?: number;
    cleaningFee?: number;
    tentName?: string;
    /** A chairs-and-tables order (no tent) or a tent booking. */
    kind?: 'tents' | 'extras';
    /** Chairs-and-tables order: the tents it goes to. */
    linkedTents?: string[];
}

export async function sendReceipt(data: ReceiptData): Promise<SendResult> {
    if (!process.env.RESEND_API_KEY) {
        console.warn("RESEND_API_KEY is missing. Email skipped.");
        return { success: false, error: 'RESEND_API_KEY missing' };
    }

    try {
        const { error } = await resend.emails.send({
            from: FROM(),
            to: [data.email],
            subject: data.kind === 'extras'
                ? `Chairs and Tables Order Confirmed - ${data.transactionRef}`
                : `Booking Confirmed - ${data.transactionRef}`,
            react: <BookingReceipt
                customerName={data.name}
                bookingDetails={data.bookingDetails}
                transactionRef={data.transactionRef}
                amount={data.amount}
                date={data.date}
                chairs={data.chairs}
                tables={data.tables}
                baseFee={data.baseFee}
                logisticsFee={data.logisticsFee}
                cleaningFee={data.cleaningFee}
                tentName={data.tentName}
                kind={data.kind}
                linkedTents={data.linkedTents}
            />,
        });

        if (error) {
            console.error('Receipt email failed for', data.transactionRef, error.message);
            return { success: false, error };
        }
        return { success: true };

    } catch (e) {
        console.error('Receipt email failed for', data.transactionRef, e instanceof Error ? e.message : e);
        return { success: false, error: e };
    }
}

interface NeedsAttentionData {
    email: string;
    name: string;
    transactionRef: string;
    amount: number;
    tentName?: string;
    /** Tents we could still book for them. */
    bookedStations: string[];
    /** Tents paid for that an admin still has to assign. */
    unassignedCount: number;
}

function NeedsAttentionEmail(props: NeedsAttentionData) {
    return (
        <div style={{ fontFamily: 'Arial, sans-serif', color: '#0f172a', lineHeight: 1.5 }}>
            <h2>Payment received</h2>
            <p>Hello {props.name},</p>
            <p>
                We have received your payment of ₦{props.amount.toLocaleString()} (reference {props.transactionRef})
                {props.tentName ? <> for &ldquo;{props.tentName}&rdquo;</> : null}.
            </p>
            {props.bookedStations.length > 0 ? (
                <p>These tents are booked for you: {props.bookedStations.join(', ')}.</p>
            ) : null}
            <p>
                {props.unassignedCount === 1 ? 'One tent you paid for was' : `${props.unassignedCount} tents you paid for were`}{' '}
                taken by someone else while your payment was being confirmed. An admin will assign you{' '}
                {props.unassignedCount === 1 ? 'a replacement tent' : 'replacement tents'} and contact you. You don&apos;t need to pay again.
            </p>
            <p>Please keep this email and your payment reference.</p>
        </div>
    );
}

export async function sendNeedsAttentionNotice(data: NeedsAttentionData): Promise<SendResult> {
    if (!process.env.RESEND_API_KEY) {
        console.warn("RESEND_API_KEY is missing. Email skipped.");
        return { success: false, error: 'RESEND_API_KEY missing' };
    }

    try {
        const { error } = await resend.emails.send({
            from: FROM(),
            to: [data.email],
            subject: `Payment received - ${data.transactionRef}`,
            react: <NeedsAttentionEmail {...data} />,
        });
        if (error) {
            console.error('Notice email failed for', data.transactionRef, error.message);
            return { success: false, error };
        }
        return { success: true };
    } catch (e) {
        console.error('Notice email failed for', data.transactionRef, e instanceof Error ? e.message : e);
        return { success: false, error: e };
    }
}
