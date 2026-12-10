// The ceremony's details, as printed on the official invitation flyer
// (public/images/induction-flyer.jpg). Change them here if the flyer changes.

export const ceremony = {
    name: 'Graduateship Induction Ceremony',
    cohort: '2025/2026 engineering graduates',
    organisers: 'The NSE Ibadan Branch (Premier Branch) and the Faculty of Technology, University of Ibadan,',
    date: 'Wednesday, 6 January 2027',
    dateShort: '6 January 2027',
    isoDate: '2027-01-06T10:00:00+01:00',
    time: '10:00am',
    venue: 'Faculty of Technology Large Lecture Theatre',
};

export interface Person {
    role: string;
    name: string;
    letters?: string;
    title: string;
    /** As printed on the flyer, for RSVP contacts only. */
    phone?: string;
}

export const programme: Person[] = [
    { role: 'Chairman of the Occasion', name: 'Engr. Ali Alimasuya Rabiu', letters: 'FNSE, FAEng', title: 'President, The Nigerian Society of Engineers' },
    // The flyer prints "Nigeria NLG Limited"; the company is Nigeria LNG Limited.
    { role: 'Keynote Speaker', name: 'Engr. Adeleye Falade', letters: 'FNSE', title: 'MD/CEO, Nigeria LNG Limited' },
    { role: 'Chief Host', name: 'Professor P. O. Olapegba', letters: 'FNPA', title: 'Vice-Chancellor, University of Ibadan' },
    { role: 'Host', name: 'Engr. Ayokunnu Olukunmi Ojedele', letters: 'MNSE, FNIMechE', title: 'Chairman, NSE Ibadan Branch' },
    { role: 'Host', name: 'Prof. A. I. Bamgboye', letters: 'MNIAE, MNSE, Regd. Engr (COREN)', title: 'Dean, Faculty of Technology, University of Ibadan' },
];

export const rsvp: Person[] = [
    { role: 'RSVP', name: 'Engr. Dr I. E. Edem', title: 'Sub-Dean Undergraduate', phone: '08066364823' },
    { role: 'RSVP', name: 'Engr. Victor Olusina Ogunranti', letters: 'FNSE, FNIMechE', title: 'Vice Chairman, NSE Ibadan Branch', phone: '08038640148' },
];

/** 0806 636 4823 */
export function formatPhone(digits: string): string {
    return digits.replace(/^(\d{4})(\d{3})(\d{4})$/, '$1 $2 $3');
}

/** +2348066364823, for tel: links. */
export function phoneHref(digits: string): string {
    return `tel:+234${digits.replace(/^0/, '')}`;
}
