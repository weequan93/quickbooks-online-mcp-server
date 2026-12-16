# QuickBooks Online MCP Server

<div align="center">

**A comprehensive Model Context Protocol (MCP) server for QuickBooks Online**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Account module](https://img.shields.io/badge/Account_module-5_tools-green.svg)](#account-reconciliation-module)
[![Entities](https://img.shields.io/badge/Entities-29-orange.svg)](#entities)
[![Reports](https://img.shields.io/badge/Reports-11-purple.svg)](#reports)

[Quick Start](#quick-start) | [Available Tools](#available-tools) | [Authentication](#authentication) | [Documentation](#documentation)

</div>

---

## Overview

This MCP server provides complete QuickBooks Online API integration for Claude Code and other MCP-compatible clients. It includes full CRUD operations for 29 entity types and 11 financial reports, giving you comprehensive access to QuickBooks Online functionality.

### Key Features

- **Optional account reconciliation module** with two reads, three approval-gated writes and offline evidence inspection
- **29 Entity Types** - Full CRUD operations (Create, Read, Update, Delete, Search)
- **11 Financial Reports** - Balance Sheet, P&L, Cash Flow, and more
- **OAuth 2.0 Authentication** - Secure token-based authentication
- **TypeScript** - Full type safety with Zod validation
- **Tested** - Jest test suite with ESM support

---

## Quick Start

### Installation

```bash
# Clone the repository
git clone https://github.com/your-username/mcp-quickbooks-online.git
cd mcp-quickbooks-online

# Install dependencies
npm install

# Build the project
npm run build
```

### Configuration

Create a `.env` file in the root directory:

```env
QUICKBOOKS_CLIENT_ID=your_client_id
QUICKBOOKS_CLIENT_SECRET=your_client_secret
QUICKBOOKS_ENVIRONMENT=sandbox
QUICKBOOKS_REFRESH_TOKEN=your_refresh_token
QUICKBOOKS_REALM_ID=your_realm_id
```

### Claude Code Integration

Add to your Claude Code MCP configuration:

```json
{
  "mcpServers": {
    "quickbooks": {
      "command": "node",
      "args": ["path/to/mcp-quickbooks-online/dist/index.js"],
      "env": {
        "QUICKBOOKS_CLIENT_ID": "your_client_id",
        "QUICKBOOKS_CLIENT_SECRET": "your_client_secret",
        "QUICKBOOKS_REFRESH_TOKEN": "your_refresh_token",
        "QUICKBOOKS_REALM_ID": "your_realm_id",
        "QUICKBOOKS_ENVIRONMENT": "sandbox"
      }
    }
  }
}
```

---

## Account reconciliation module

The [account module](src/account/) can call an independent account service or inspect saved evidence offline. The historical reference `2026-12-16.2` documents partial business fields. Your service determines which additional fields it requires and whether it can actually post to an accounting provider. These five paths are separate from the QuickBooks OAuth client.

### Run with saved evidence

Build with `npm run build` (tested with Node.js 22). Run `node /absolute/path/to/dist/account-server.js` over stdio. With no account configuration, all five tools are read-only. Pass sanitized evidence under `params`. The [synthetic fixtures](tests/fixtures/reconciliation-examples.json) illustrate the local inputs.

| Tool | Available inputs and behavior |
|---|---|
| `account_get_transactions` | Pass `pages` containing individual feed response bodies, in order. Reads `items` and the observed `totalTransactionsCount`. Also accepts the unverified parser variant `txnList.olbTxns`. |
| `account_advanced_match_details` | Pass a saved lookup in `response`. Reads `olbTxn` and `homeCurrencyMatchingTxns`. Preserves numeric and string amounts. A candidate requires independent verification. |
| `account_batch_accept_transactions` | Inspect an optional `request.txnList.olbTxns` fragment (up to 20 MATCH or ADD rows) or `response.acceptedTxns`. Returns recorded accounts, links and count when available. |
| `account_accept_transactions` | Inspect one `request.olbTxns` selection or a saved `response`. Reports whether the key `success` exists and preserves its supplied value. The historical log establishes neither its type nor meaning. |
| `account_sales_receipt` | Compare `request.DepositToAccountRef.value` with an optional separate `receiptRead.DepositToAccountRef.value`. Confirm company and receipt identity independently. The documented fallback applied to Leathersolution Pte Ltd. Management used its accounting connector. |

When inspecting evidence, the last three tools return `submitted: false` locally. Supplying a saved `response` or `receiptRead` always keeps the call offline. **With a configured service, supplying only `params.request` on a write tool prompts for a real POST.**

For example, inspect a saved feed body with `account_get_transactions`.

```json
{
  "params": {
    "pages": [
      { "items": [{ "olbTxnDate": "2030-03-07", "amount": 42.5 }], "totalTransactionsCount": 1 }
    ],
    "startDate": "2030-03-01",
    "endDate": "2030-03-31"
  }
}
```

The `pages`, `request`, `response` and `receiptRead` wrappers are MCP inputs only. Extract the response bodies from any saved capture wrappers. Reporting dates are inclusive local filters on ISO `olbTxnDate`. The returned total reflects the latest reported source count, before local filtering.

### Configure the account service

For a separately authorized service, copy [`.env.account.example`](.env.account.example) to `.env.account` beside `package.json`. Set the exact base path and quoted service headers. Alternatively supply both values together in the MCP host environment, which takes precedence. Keep keys out of the tracked `.env` file.

```dotenv
ACCOUNT_API_BASE_URL=https://your-service.example.invalid/account
ACCOUNT_API_HEADERS="  -H 'api-key: example-key' \
  -H 'api-pass: example-pass'"
```

For Codex, the same two settings can go in the existing server's `[mcp_servers.<server_name>.env]` table in `.codex/config.toml`. A TOML multiline literal string preserves the pasted backslashes. Replace the fictional values with settings from your independent service and keep the file out of version control.

```toml
ACCOUNT_API_BASE_URL = "https://your-service.example.invalid/account"
ACCOUNT_API_HEADERS = '''
  -H 'api-key: example-key' \
  -H 'api-pass: example-pass'
'''
```

The header parser supports quoted `-H` and `--header` entries and trailing continuation backslashes. For an independent service that uses a numeric passkey, add `-b 'x-pass-key:00123'` on its own line inside the same header block. The MCP sends `Passkey: x-pass-key:00123` on reads and approved writes. This custom flag preserves the prefix and leading zeros. Only one `Passkey` header is allowed, including any supplied with `-H`.


### Troubleshoot offline tools

If either account setting is supplied by the MCP host, the server uses that environment for both values and ignores `.env.account`. Check the active server's environment in the project's `.codex/config.toml` when troubleshooting Codex. To switch to `.env.account`, remove both overrides from that profile and restart the server.


### Approved POST requests

Pass the JSON object to send under `params.request` and omit saved evidence. Only that object is serialized. The client preserves additional business fields for matches and batches. It never fills in missing record IDs, versions or other service-specific values.

| Tool | POST path relative to the configured base | Body |
|---|---|---|
| `account_batch_accept_transactions` | `batchAcceptTransactions?acceptOnly=true` | `txnList.olbTxns` containing 1–20 rows |
| `account_accept_transactions` | `acceptTransactions` | `olbTxns` containing a single bank row and at most one selected receipt |
| `account_sales_receipt` | `salesreceipt?operation=update` | `sparse: true` and `DepositToAccountRef.value`, optionally `Id` and `SyncToken`. Only the deposit destination can change. |

Each POST requires interactive MCP approval (elicitation). Review the exact destination and JSON body before approving. Receipt changes require separate approval. Declining, cancelling or using a client without elicitation prevents the request.

The caller receives `{ "status": 422, "body": { "message": "Missing field" } }` for an illustrative HTTP 422 JSON response. JSON, plain text, malformed JSON and empty responses are supported. Empty bodies become `null`. The adapter masks reflected credential values, omits response headers, and marks non-2xx replies as MCP errors while retaining their bodies. The result is available as both text and structured content.

There are no automatic retries. A successful HTTP response alone cannot confirm a link. Verify the intended allocation in Accepted and the disappearance of the row from Pending. Read the receipt separately to check a deposit change. If the outcome is unclear, check before resubmitting.

### GET requests

- `account_get_transactions` accepts `accountId`, `reviewState` (default `PENDING`, also `ACCEPTED`), `sort` (default `txnDate`), `ignoreMatching` (default false) and `useCache` (default true). These are the only five query fields. The adapter manages `x-range`. It uses `items=0-49` as its convention for inclusive zero-based ranges. The historical reference does not establish the exact header syntax. Set `startIndex`, `pageSize` (1–50), or `allPages: false` locally to control scanning. Full pages trigger another range even when the reported total appears complete.
- `account_advanced_match_details` accepts `id`, `lowDate`, `highDate` and `initial` (default true). It makes a single lookup without a range header.

The final `x-content-range` may retain the requested upper bound. For example, the historical 69-row feed returned 50 rows with `items 0-49/69`, then 19 with `items 50-99/69`. The reader accepts either that second header or `items 50-68/69`. This example comes from a separate capture and establishes no transaction count for Management LS1.

Restart the MCP server after changing settings. The combined QuickBooks entry point `dist/index.js` also includes the five tools when account service settings are present. Use one entry point to avoid duplicate tools.

## Available Tools

### Entities

Complete CRUD operations are available for all entity types:

| Entity | Create | Get | Update | Delete | Search |
|--------|:------:|:---:|:------:|:------:|:------:|
| **Customer** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Invoice** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Estimate** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Bill** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Vendor** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Employee** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Account** | ✅ | ✅ | ✅ | - | ✅ |
| **Item** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Journal Entry** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Bill Payment** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Purchase** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Payment** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Sales Receipt** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Credit Memo** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Refund Receipt** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Purchase Order** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Vendor Credit** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Deposit** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Transfer** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Time Activity** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Class** | ✅ | ✅ | ✅ | - | ✅ |
| **Department** | ✅ | ✅ | ✅ | - | ✅ |
| **Term** | ✅ | ✅ | ✅ | - | ✅ |
| **Payment Method** | ✅ | ✅ | ✅ | - | ✅ |
| **Tax Code** | - | ✅ | - | - | ✅ |
| **Tax Rate** | - | ✅ | - | - | ✅ |
| **Tax Agency** | - | ✅ | - | - | ✅ |
| **Company Info** | - | ✅ | ✅ | - | - |
| **Attachable** | ✅ | ✅ | ✅ | ✅ | ✅ |

### Reports

| Report | Tool Name | Description |
|--------|-----------|-------------|
| **Balance Sheet** | `get_balance_sheet` | Assets, liabilities, and equity snapshot |
| **Profit & Loss** | `get_profit_and_loss` | Income and expenses over a period |
| **Cash Flow** | `get_cash_flow` | Cash inflows and outflows |
| **Trial Balance** | `get_trial_balance` | Debit and credit balances |
| **General Ledger** | `get_general_ledger` | Complete transaction history |
| **Posted Bank Transactions** | `get_posted_bank_transactions` | Posted bank-account ledger rows from General Ledger; not Banking tab Pending/For review feed rows |
| **Customer Sales** | `get_customer_sales` | Sales by customer |
| **Aged Receivables** | `get_aged_receivables` | Outstanding customer invoices |
| **Aged Receivables Detail** | `get_aged_receivables_detail` | Detailed aging breakdown |
| **Customer Balance** | `get_customer_balance` | Current customer balances |
| **Aged Payables** | `get_aged_payables` | Outstanding vendor bills |
| **Vendor Expenses** | `get_vendor_expenses` | Expenses by vendor |

---

## Tool Reference

<details>
<summary><strong>Customer Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_customer` | Create a new customer |
| `get_customer` | Get customer by ID |
| `update_customer` | Update customer details |
| `delete_customer` | Delete a customer |
| `search_customers` | Search customers with filters |

</details>

<details>
<summary><strong>Invoice Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_invoice` | Create a new invoice with customer, terms, dates, tax, exchange rate, line items, and attachments |
| `get_invoice` | Get invoice by ID |
| `update_invoice` | Update invoice details |
| `delete_invoice` | Delete/void an invoice |
| `search_invoices` | Search invoices with filters |

</details>

<details>
<summary><strong>Payment Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_payment` | Record a customer payment |
| `get_payment` | Get payment by ID |
| `update_payment` | Update payment details |
| `delete_payment` | Void a payment |
| `search_payments` | Search payments with filters |

</details>

<details>
<summary><strong>Bill & Vendor Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_bill` | Create a supplier bill with one category expense row |
| `get_bill` | Get bill by ID |
| `update_bill` | Update bill details |
| `delete_bill` | Delete a bill |
| `search_bills` | Search bills with filters |
| `create_vendor` | Create a new vendor |
| `get_vendor` | Get vendor by ID |
| `update_vendor` | Update vendor details |
| `delete_vendor` | Delete a vendor |
| `search_vendors` | Search vendors with filters |
| `create_bill_payment` | Create a bill payment |
| `get_bill_payment` | Get bill payment by ID |
| `update_bill_payment` | Update bill payment |
| `delete_bill_payment` | Delete a bill payment |
| `search_bill_payments` | Search bill payments |

</details>

<details>
<summary><strong>Sales Receipt & Credit Memo Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_sales_receipt` | Create a sales receipt |
| `get_sales_receipt` | Get sales receipt by ID |
| `update_sales_receipt` | Update sales receipt |
| `delete_sales_receipt` | Void a sales receipt |
| `search_sales_receipts` | Search sales receipts |
| `create_credit_memo` | Create a credit memo |
| `get_credit_memo` | Get credit memo by ID |
| `update_credit_memo` | Update credit memo |
| `delete_credit_memo` | Void a credit memo |
| `search_credit_memos` | Search credit memos |
| `create_refund_receipt` | Create a refund receipt |
| `get_refund_receipt` | Get refund receipt by ID |
| `update_refund_receipt` | Update refund receipt |
| `delete_refund_receipt` | Void a refund receipt |
| `search_refund_receipts` | Search refund receipts |

</details>

<details>
<summary><strong>Banking Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_deposit` | Create a bank deposit |
| `get_deposit` | Get deposit by ID |
| `update_deposit` | Update deposit details |
| `delete_deposit` | Delete a deposit |
| `search_deposits` | Search deposits |
| `create_transfer` | Create an account transfer |
| `get_transfer` | Get transfer by ID |
| `update_transfer` | Update transfer details |
| `delete_transfer` | Delete a transfer |
| `search_transfers` | Search transfers |
| `get_posted_bank_transactions` | Read posted bank-account ledger rows for reconciliation; does not read Pending/For review bank-feed rows |

QuickBooks Online Banking tab Pending/For review bank-feed transactions are separate from posted ledger transactions. The [account module](#account-reconciliation-module) reads saved feed evidence or a compatible read service.

</details>

<details>
<summary><strong>Purchase Order & Vendor Credit Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_purchase_order` | Create a purchase order |
| `get_purchase_order` | Get purchase order by ID |
| `update_purchase_order` | Update purchase order |
| `delete_purchase_order` | Delete a purchase order |
| `search_purchase_orders` | Search purchase orders |
| `create_vendor_credit` | Create a vendor credit |
| `get_vendor_credit` | Get vendor credit by ID |
| `update_vendor_credit` | Update vendor credit |
| `delete_vendor_credit` | Delete a vendor credit |
| `search_vendor_credits` | Search vendor credits |

</details>

<details>
<summary><strong>Time Tracking Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_time_activity` | Create a time activity |
| `get_time_activity` | Get time activity by ID |
| `update_time_activity` | Update time activity |
| `delete_time_activity` | Delete a time activity |
| `search_time_activities` | Search time activities |

</details>

<details>
<summary><strong>Classification Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_class` | Create a class |
| `get_class` | Get class by ID |
| `update_class` | Update class details |
| `search_classes` | Search classes |
| `create_department` | Create a department |
| `get_department` | Get department by ID |
| `update_department` | Update department |
| `search_departments` | Search departments |

</details>

<details>
<summary><strong>Settings Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `create_term` | Create a payment term |
| `get_term` | Get term by ID |
| `update_term` | Update term details |
| `search_terms` | Search terms |
| `create_payment_method` | Create a payment method |
| `get_payment_method` | Get payment method by ID |
| `update_payment_method` | Update payment method |
| `search_payment_methods` | Search payment methods |

</details>

<details>
<summary><strong>Tax Tools</strong></summary>

| Tool | Description |
|------|-------------|
| `get_tax_code` | Get tax code by ID |
| `search_tax_codes` | Search tax codes |
| `get_tax_rate` | Get tax rate by ID |
| `search_tax_rates` | Search tax rates |
| `get_tax_agency` | Get tax agency by ID |
| `search_tax_agencies` | Search tax agencies |

</details>

<details>
<summary><strong>Company & Attachments</strong></summary>

| Tool | Description |
|------|-------------|
| `get_company_info` | Get company information |
| `update_company_info` | Update company info |
| `create_attachable` | Create an attachment |
| `get_attachable` | Get attachment by ID |
| `update_attachable` | Update attachment |
| `delete_attachable` | Delete an attachment |
| `search_attachables` | Search attachments |

</details>

---

## Authentication

### Getting QuickBooks API Credentials

1. Go to the [Intuit Developer Portal](https://developer.intuit.com/)
2. Create a new app or select an existing one
3. Get the **Client ID** and **Client Secret** from the app's keys section
4. Add `http://localhost:8000/callback` to the app's Redirect URIs

### Option 1: Using Environment Variables (Recommended)

If you have existing tokens:

```env
QUICKBOOKS_CLIENT_ID=your_client_id
QUICKBOOKS_CLIENT_SECRET=your_client_secret
QUICKBOOKS_REFRESH_TOKEN=your_refresh_token
QUICKBOOKS_REALM_ID=your_realm_id
QUICKBOOKS_ENVIRONMENT=sandbox
```

### Option 2: OAuth Flow

If you don't have tokens, the server can initiate an OAuth flow that:
- Starts a temporary local server
- Opens your browser for authentication
- Saves tokens to your `.env` file
- Closes automatically when complete

---

## Development

### Building

```bash
npm run build
```

### Testing

```bash
npm test
```

The default command enforces a repository-wide 100% coverage threshold. To run the account module tests in isolation, use `npm test -- --runInBand tests/unit/account`. They use fictional fixtures and mocked HTTP requests.

### Project Structure

```
src/
├── account/          # Independent reconciliation service client, schemas and MCP tools
├── account-server.ts # Standalone account MCP entry point
├── clients/          # QuickBooks API client
├── handlers/         # Business logic handlers (87 files)
├── tools/           # MCP tool definitions
├── helpers/         # Utility functions
├── types/           # TypeScript types
└── index.ts         # Server entry point

tests/
├── fixtures/        # Fictional API examples
├── unit/            # Unit tests
│   ├── account/     # Account configuration and MCP tests
│   ├── handlers/    # Handler tests (11 test files)
│   └── helpers/     # Helper tests
└── mocks/           # Test mocks

docs/
├── ARCHITECTURE.md  # System architecture & design patterns
├── TESTING.md       # Testing guide & patterns
└── plans/           # Development plans
```

---

## Documentation

| Document | Description |
|----------|-------------|
| [CHANGELOG.md](CHANGELOG.md) | Version history and all changes |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, patterns, and design decisions |
| [docs/TESTING.md](docs/TESTING.md) | Testing strategy, ESM patterns, and coverage guide |

---

## Error Handling

If you encounter connection errors:

1. Verify all environment variables are set correctly
2. Check that tokens are valid and not expired
3. Ensure the QuickBooks app has the correct redirect URIs
4. For sandbox testing, use `QUICKBOOKS_ENVIRONMENT=sandbox`

---

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

---

## License

MIT License - see [LICENSE](LICENSE) for details.

---

## Acknowledgments

- Based on [Intuit's QuickBooks Online MCP Server](https://github.com/intuit/quickbooks-online-mcp-server)
- Built with the [Model Context Protocol](https://modelcontextprotocol.io/)
