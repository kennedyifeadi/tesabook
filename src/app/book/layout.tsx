import type { Metadata } from 'next';

export const metadata: Metadata = {
    title: 'Book a tent | TESA Induction',
    description:
        'Choose a spot around the Faculty of Technology, pick up to 3 tents, add chairs and tables, and pay online for the TESA Induction on 6 January 2027.',
};

export default function BookLayout({ children }: { children: React.ReactNode }) {
    return children;
}
