# Hard user deletion with SetNull history preservation in shared budgets

To satisfy Google Play's mandatory in-app and web account deletion requirement, deleting an account will hard-delete the `User` row, delete solo budgets where the user is the sole member, block deletion if the user is the sole `OWNER` of a **Shared budget** that still has other members (requiring ownership transfer or budget deletion first), and set `userId = null` (`onDelete: SetNull`, displayed as «Πρώην μέλος» / "Former member") on historical expenses, planned expenses, savings transactions, month bonuses, and activity logs in any **Shared budget** they participated in.

## Considered Options

- **Cascade-deleting user rows across shared budgets**: Rejected because deleting one member's expenses or savings transactions would corrupt the remaining household members' monthly totals and savings ledger balances.
- **Soft-anonymizing the `User` row in place**: Rejected in favor of genuine row deletion for cleaner GDPR / Google Play Data Deletion compliance and simpler re-registration with the same email.

## Consequences

- Requires a non-destructive additive Prisma migration making `userId` nullable (`onDelete: SetNull`) on `Expense`, `PlannedExpense`, `SavingsTransaction`, `MonthBonus`, and `ActivityLog`, and `paidByUserId` nullable (`onDelete: SetNull`) on `InvoiceBill`.
- UI surfaces that display creator or payer attribution must gracefully fall back to the localized «Πρώην μέλος» / "Former member" label when the user reference is null.
