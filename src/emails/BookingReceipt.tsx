import {
    Body,
    Container,
    Column,
    Head,
    Heading,
    Hr,
    Html,
    Preview,
    Row,
    Section,
    Text,
    Tailwind,
} from "@react-email/components";

interface BookingReceiptProps {
    customerName?: string;
    bookingDetails?: string[];
    transactionRef?: string;
    amount?: number;
    date?: string;
    chairs?: number;
    tables?: number;
    /** Accepted for compatibility but not shown: older records saved it as 0. */
    baseFee?: number;
    logisticsFee?: number;
    /** 0 on bookings made before cleaning was charged on its own. */
    cleaningFee?: number;
    tentName?: string;
    /** A chairs-and-tables order (no tent) or a tent booking. */
    kind?: 'tents' | 'extras';
    /** Chairs-and-tables order: the tents it goes to. */
    linkedTents?: string[];
    /**
     * Set only when TESA changes a booking after payment (e.g. a tent move):
     * shown in a highlighted box above the details. The website never sets it.
     */
    notice?: string;
}

// Defaults are neutral: the real email always passes every value from src/lib/email.tsx.
// Sample data for the react-email preview lives in BookingReceipt.PreviewProps below.
export const BookingReceipt = ({
    customerName = "Valued Customer",
    bookingDetails = [],
    transactionRef = "",
    amount = 0,
    date = "",
    chairs = 0,
    tables = 0,
    logisticsFee = 0,
    cleaningFee = 0,
    tentName = "",
    kind = 'tents',
    linkedTents = [],
    notice,
}: BookingReceiptProps) => {
    const isExtras = kind === 'extras';
    // Older bookings charged logistics and cleaning as one fee; chairs-and-tables orders pay neither.
    const logisticsLabel = cleaningFee > 0 ? 'Logistics and placement' : 'Logistics and cleaning';
    return (
        <Html>
            <Head />
            <Preview>{notice ?? (isExtras ? 'Your chairs and tables order for the TESA Induction is confirmed.' : 'Your booking for the TESA Induction is confirmed.')}</Preview>
            <Tailwind
                config={{
                    theme: {
                        extend: {
                            colors: {
                                brand: "#4f46e5", // Indigo-600
                                offwhite: "#f8fafc",
                            },
                        },
                    },
                }}
            >
                <Body className="bg-offwhite my-auto mx-auto font-sans">
                    <Container className="border border-solid border-[#eaeaea] rounded my-[40px] mx-auto p-[20px] max-w-[465px] bg-white">
                        <Section className="mt-[32px]">
                            {/* Logo or Title Placeholder */}
                            <Heading className="text-black text-[24px] font-normal text-center p-0 my-[30px] mx-0">
                                <strong>TESA Induction</strong>
                            </Heading>
                        </Section>

                        <Heading className="text-black text-[20px] font-normal text-center p-0 my-[30px] mx-0">
                            {isExtras ? 'Chairs and Tables Order Confirmed' : 'Tent Reservation Confirmed'}
                        </Heading>

                        <Text className="text-black text-[14px] leading-[24px]">
                            Hello {customerName},
                        </Text>
                        <Text className="text-black text-[14px] leading-[24px]">
                            {isExtras
                                ? 'Thank you for ordering more chairs and tables for the TESA Induction. Your payment has been processed successfully.'
                                : 'Thank you for booking your tent(s) for the TESA Induction. Your payment has been processed successfully.'}
                        </Text>
                        {notice && (
                            <Section className="mt-[16px] p-[16px] bg-amber-50 border border-solid border-amber-200 rounded">
                                <Text className="m-0 text-[14px] leading-[22px] text-black">
                                    <strong>Update:</strong> {notice}
                                </Text>
                            </Section>
                        )}

                        <Section className="mt-[32px] mb-[32px] p-[20px] bg-gray-50 rounded">
                            <Text className="m-0 text-[12px] text-gray-500 uppercase tracking-widest">
                                Transaction Reference
                            </Text>
                            <Text className="m-0 text-[14px] font-medium text-black mb-[20px]">
                                {transactionRef}
                            </Text>

                            {date && (
                                <>
                                    <Text className="m-0 text-[12px] text-gray-500 uppercase tracking-widest">
                                        Date
                                    </Text>
                                    <Text className="m-0 text-[14px] font-medium text-black mb-[20px]">
                                        {date}
                                    </Text>
                                </>
                            )}

                            <Text className="m-0 text-[12px] text-gray-500 uppercase tracking-widest">
                                {isExtras ? 'For the Tent Named' : 'Preferred Tent Name'}
                            </Text>
                            <Text className="m-0 text-[18px] font-bold text-brand mb-[20px]">
                                {tentName || "N/A"}
                            </Text>

                            {isExtras && linkedTents.length > 0 && (
                                <>
                                    <Text className="m-0 text-[12px] text-gray-500 uppercase tracking-widest">
                                        {linkedTents.length === 1 ? 'Your Tent' : 'Your Tents'}
                                    </Text>
                                    <Text className="m-0 text-[14px] font-medium text-black mb-[20px]">
                                        {linkedTents.join(' · ')}
                                    </Text>
                                </>
                            )}

                            <Text className="m-0 text-[12px] text-gray-500 uppercase tracking-widest">
                                {isExtras ? 'Order Details' : 'Reservation Details'}
                            </Text>
                            <ul className="pl-5 m-0 mb-[20px]">
                                {!isExtras && (
                                    <li className="text-[14px] font-medium text-black mb-1">
                                        Tents Booked: {bookingDetails.length}
                                    </li>
                                )}
                                {chairs > 0 && (
                                    <li className="text-[14px] font-medium text-black mb-1">
                                        Chairs: {chairs} Dozen
                                    </li>
                                )}
                                {tables > 0 && (
                                    <li className="text-[14px] font-medium text-black mb-1">
                                        Tables: {tables} Units
                                    </li>
                                )}
                                {logisticsFee > 0 && (
                                    <li className="text-[14px] font-medium text-black mb-1">
                                        {logisticsLabel}: ₦{logisticsFee.toLocaleString()}
                                    </li>
                                )}
                                {cleaningFee > 0 && (
                                    <li className="text-[14px] font-medium text-black mb-1">
                                        Cleaning: ₦{cleaningFee.toLocaleString()}
                                    </li>
                                )}
                            </ul>

                            {bookingDetails.length > 0 && (
                                <>
                                    <Text className="m-0 text-[12px] text-gray-500 uppercase tracking-widest mt-4">
                                        Assigned Tents
                                    </Text>
                                    <ul className="pl-5 m-0 mb-[20px]">
                                        {bookingDetails.map((detail, index) => (
                                            <li key={index} className="text-[14px] text-gray-600 mb-1">
                                                {detail}
                                            </li>
                                        ))}
                                    </ul>
                                </>
                            )}

                            <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

                            <Row>
                                <Column align="left">
                                    <Text className="m-0 text-[14px] font-semibold text-black">
                                        TOTAL PAID
                                    </Text>
                                </Column>
                                <Column align="right">
                                    <Text className="m-0 text-[18px] font-bold text-brand">
                                        ₦{amount?.toLocaleString()}
                                    </Text>
                                </Column>
                            </Row>
                        </Section>

                        <Text className="text-black text-[14px] leading-[24px]">
                            Please show this email at the venue entrance.
                        </Text>

                        <Hr className="border border-solid border-[#eaeaea] my-[26px] mx-0 w-full" />

                        <Text className="text-[#666666] text-[12px] leading-[24px] text-center">
                            Technology Engineering Students Association
                        </Text>
                    </Container>
                </Body>
            </Tailwind>
        </Html>
    );
};

BookingReceipt.PreviewProps = {
    customerName: "Ada Obi",
    bookingDetails: ["Sample Venue, Tent 5"],
    transactionRef: "TESA-PREVIEW-0001",
    amount: 21000,
    date: "December 9, 2026",
    chairs: 1,
    tables: 1,
    baseFee: 8000,
    logisticsFee: 5000,
    cleaningFee: 1500,
    tentName: "Team Preview",
} satisfies BookingReceiptProps;

export default BookingReceipt;
