# Plaid Webhook Service

A Vercel Edge Function service for handling Plaid webhooks and managing financial data in Supabase. This service processes webhook events from Plaid, synchronizes transaction data, and provides deletion capabilities for financial records.

## 🚀 Features

- **Webhook Processing**: Handles Plaid webhooks for transactions and item updates
- **Transaction Sync**: Automatically syncs transaction data when items are added/updated
- **Data Deletion**: Comprehensive deletion capabilities with Plaid API integration
- **User Management**: Support for user deletion and clean slate operations
- **Error Handling**: Robust error handling with detailed logging

## 📋 Prerequisites

- Node.js 18+
- Vercel account
- Supabase project
- Plaid account with webhook access

## 🛠️ Environment Variables

Create a `.env.local` file with the following variables:

```bash
# Supabase Configuration
SUPABASE_URL=your_supabase_url
SUPABASE_SECRET_KEY=your_supabase_secret_key

# Plaid Configuration
PLAID_CLIENT_ID=your_plaid_client_id
PLAID_SECRET=your_plaid_secret
PLAID_ENV=sandbox  # or 'development' or 'production'
```

## 📁 Project Structure

```
├── api/
│   ├── delete.js              # Delete endpoint
│   ├── sync-item.js           # Transaction sync endpoint
│   └── webhooks/
│       └── plaid.js           # Plaid webhook handler
├── lib/
│   ├── item-status.js         # Item status management
│   ├── plaid-client.js        # Plaid API client
│   ├── retry.js               # Retry logic utilities
│   ├── supabase.js            # Supabase client
│   └── sync-transactions.js   # Transaction sync logic
├── openapi.yaml               # OpenAPI specification
└── README.md                  # This file
```

## 🔌 API Endpoints

### 1. Plaid Webhooks (`POST /api/webhooks/plaid`)

Handles incoming webhooks from Plaid for transaction and item updates.

**Request Body:**
```json
{
  "webhook_type": "TRANSACTIONS",
  "webhook_code": "SYNC_UPDATES_AVAILABLE",
  "item_id": "item-123"
}
```

**Response:**
```json
{
  "success": true
}
```

**Supported Webhook Types:**
- `TRANSACTIONS`: Transaction-related events
- `ITEM`: Item-related events (errors, status changes, etc.)

### 2. Transaction Sync (`POST /api/sync-item`)

Triggered by Supabase database webhooks to sync transactions for Plaid items.

**Request Body:**
```json
{
  "type": "INSERT",
  "table": "plaid_items",
  "record": {
    "plaid_item_id": "item-123",
    "plaid_access_token": "access-sandbox-abc123",
    "user_id": "user-456",
    "sync_cursor": null,
    "sync_status": "pending"
  }
}
```

**Response:**
```json
{
  "success": true,
  "plaid_item_id": "item-123",
  "transactions_added": 25,
  "transactions_updated": 3,
  "next_cursor": "cursor-abc123"
}
```

### 3. Delete Data (`POST /api/delete`)

Comprehensive deletion endpoint supporting multiple deletion scenarios.

#### Delete by Item ID
```bash
curl -X POST /api/delete \
  -H "Content-Type: application/json" \
  -d '{"item_id": "item-123"}'
```

#### Delete by Account ID
```bash
curl -X POST /api/delete \
  -H "Content-Type: application/json" \
  -d '{"account_id": "account-456"}'
```

#### Delete User (Mark as Deleted)
```bash
curl -X POST /api/delete \
  -H "Content-Type: application/json" \
  -d '{"user_id": "user-789"}'
```

#### Clean Slate (Preserve User)
```bash
curl -X POST /api/delete \
  -H "Content-Type: application/json" \
  -d '{"user_id": "user-789", "preserve_user": true}'
```

**Response:**
```json
{
  "success": true,
  "message": "Deletion completed successfully",
  "plaid_removed": true,
  "deleted_transactions": 1250,
  "deleted_accounts": 8,
  "deleted_items": 32,
  "plaid_items_removed": 32,
  "user_marked_deleted": false,
  "preserve_user": true
}
```

## 🗃️ Database Schema

The service expects the following Supabase tables:

### `plaid_items`
- `plaid_item_id` (string, primary key)
- `plaid_access_token` (string)
- `user_id` (string)
- `status` (string)
- `sync_status` (string)
- `sync_cursor` (string)
- `error_message` (string)
- `created_at` (timestamp)
- `updated_at` (timestamp)
- `last_sync_at` (timestamp)

### `plaid_accounts`
- `id` (uuid, primary key)
- `plaid_account_id` (string)
- `plaid_item_id` (string)
- `name` (string)
- `type` (string)
- `subtype` (string)
- `created_at` (timestamp)

### `plaid_transactions`
- `id` (uuid, primary key)
- `plaid_transaction_id` (string)
- `account_id` (uuid, foreign key to plaid_accounts.id)
- `user_id` (string)
- `amount` (decimal)
- `date` (date)
- `name` (string)
- `merchant_name` (string)
- `category` (array)
- `created_at` (timestamp)

### `profiles`
- `user_id` (string, primary key)
- `deleted` (boolean)
- `created_at` (timestamp)
- `updated_at` (timestamp)

### `plaid_webhook_events`
- `id` (uuid, primary key)
- `webhook_type` (string)
- `webhook_code` (string)
- `plaid_item_id` (string)
- `payload` (jsonb)
- `processed` (boolean)
- `processed_at` (timestamp)
- `error_message` (string)
- `created_at` (timestamp)

## 🔄 Deletion Logic

### Item Deletion
1. Retrieves access token from Supabase
2. Calls Plaid `/item/remove` API
3. Deletes all related transactions, accounts, and the item

### Account Deletion
1. Checks if account is the only one for its item
2. If yes: runs full item removal process
3. If no: deletes only the specific account and its transactions

### User Deletion
- **Default behavior** (`preserve_user: false`):
  - Marks user as deleted in profiles table
  - Calls Plaid API for each item
  - Deletes all transactions, accounts, and items
- **Clean slate** (`preserve_user: true`):
  - Preserves user profile
  - Still calls Plaid API and deletes all data
  - Gives user a fresh start

## 🚀 Deployment

### Vercel Deployment

1. Install Vercel CLI:
```bash
npm i -g vercel
```

2. Deploy to Vercel:
```bash
vercel
```

3. Set environment variables in Vercel dashboard or via CLI:
```bash
vercel env add SUPABASE_URL
vercel env add SUPABASE_SECRET_KEY
vercel env add PLAID_CLIENT_ID
vercel env add PLAID_SECRET
vercel env add PLAID_ENV
```

### Webhook Configuration

Configure your Plaid webhook URL in the Plaid dashboard:
```
https://your-app.vercel.app/api/webhooks/plaid
```

## 🧪 Testing

### Local Development

1. Install dependencies:
```bash
npm install
```

2. Start local development server:
```bash
vercel dev
```

3. Test endpoints using curl or Postman with the examples above.

### Webhook Testing

Use Plaid's webhook testing tools or ngrok to test webhooks locally:

```bash
# Install ngrok
npm install -g ngrok

# Expose local server
ngrok http 3000

# Use the ngrok URL in Plaid dashboard
```

## 📊 Monitoring

The service includes comprehensive logging for:
- Webhook events and processing
- Transaction sync operations
- Deletion operations
- Error conditions

Monitor your Vercel function logs for debugging and performance insights.

## 🔒 Security

- Access tokens are retrieved from Supabase, not passed in requests
- All operations are logged for audit trails
- Proper error handling prevents sensitive data exposure
- Environment variables are used for sensitive configuration

## 📝 API Documentation

For complete API documentation, see the [OpenAPI specification](./openapi.yaml). You can use tools like Swagger UI or Postman to import and explore the API.

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## 📄 License

This project is licensed under the MIT License.
