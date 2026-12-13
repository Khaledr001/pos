# How the system works

Use these notes for "how do I…" and "what does … mean" questions. They describe screens, not this business's data: for any figure, call a tool.

- **Sales** are rung up at the POS terminals in each branch, which keep working offline and send their sales when the connection returns. A sale made offline at 11 pm counts on that day, even if it arrives the next morning. Days are the business's own days in its time zone.
- **Voided** sales are kept for the record but count nowhere. A **return** is a credit note against the original sale; returns net out of sales totals.
- **Available** stock is on hand less what is reserved for confirmed quotations. **Minimum stock** is set per product variant; an item at or below it is "low". **Reorder suggestions** (Purchases → Reorder Suggestions) group what to buy by supplier and leave out what is already on order.
- **Purchase orders** start as drafts, are sent to the supplier, then received in full or in part. Receiving adds the stock.
- **Stock adjustments** (Inventory) correct a count with a reason; every change is in the stock card and cannot be edited afterwards.
- **Prices** are set per product variant; some variants have a floor price only a manager can sell below.
- **Day close** (Sales → Day Close Registers): a manager opens the day with a cash float and closes it by counting the drawer; the difference from the expected cash is the variance.
- **Customers** can buy on credit up to their credit limit. The balance owed is what the account statement says. Payments on account are recorded on the customer's page.
- **Profit** in reports is revenue less the cost of goods sold, at the average cost when each item was sold. "Profit after expenses" also takes off the expenses recorded in the system; it is not statutory net profit.
- **E-invoicing**: invoices to businesses with a tax registration number are sent to the UAE e-invoicing network through the accredited provider set up in Settings → E-invoicing.
- **Reports** (Reports & KPIs) show sales, top products, stock health and profit for any period; most lists can be exported to Excel or CSV.
- **Roles and permissions** decide what each person sees. An owner or admin changes them in Settings → Roles.
