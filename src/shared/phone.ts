/** The same number is often saved with and without a country code, so compare the last 10 digits. */
export const phoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10);
