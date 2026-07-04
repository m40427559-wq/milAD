export function calculateAccountBalance(account = {}, entries = []) {
	const opening = Number(account.opening_balance_irr ?? account.opening_balance ?? 0) || 0;
	if (!Array.isArray(entries) || !entries.length) return opening;

	const accountId = String(account.account_id || account.key || '').trim();
	if (!accountId) return opening;

	let balance = opening;
	for (const e of entries) {
		const status = String(e.status || '').toLowerCase();
		if (status !== 'posted') continue;
		if (String(e.account_id || '').trim() !== accountId) continue;

		const amt = transactionAmountIrr(e);
		if (!amt) continue;

		const t = String(e.transaction_type || e.type || '').toLowerCase();
		if (['income', 'collection', 'transfer_in', 'credit'].includes(t)) {
			balance += amt;
		} else if (['expense', 'expense_personal', 'expense_business', 'payment', 'transfer_out', 'debit'].includes(t)) {
			balance -= amt;
		}
	}

	return balance;
}

function transactionAmountIrr(entry = {}) {
	if (entry.base_currency_amount !== undefined && entry.base_currency_amount !== null && entry.base_currency_amount !== '') {
		return Number(entry.base_currency_amount) || 0;
	}
	if (entry.amount !== undefined && entry.amount !== null && entry.amount !== '') {
		return (Number(entry.amount) || 0) * 10;
	}
	return 0;
}

export default { calculateAccountBalance };
