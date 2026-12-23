/** Ποσό σε λεπτά, γραμμένο όπως το περιμένει η γλώσσα: €10.99 ή 10,99 €. */
export function formatPrice(cents: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language === 'el' ? 'el-GR' : 'en-IE', {
    style: 'currency',
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}
