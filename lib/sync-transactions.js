import { plaidClient } from './plaid-client.js';
import { supabase } from './supabase.js';
import { updateSyncStatus } from './item-status.js';

/**
 * Sync transactions for a specific Plaid item
 * @param {string} accessToken - Plaid access token
 * @param {string} plaidItemId - Plaid item ID
 * @param {string} userId - Supabase user ID
 * @param {string|null} cursor - Last sync cursor (null for initial sync)
 * @returns {Promise<{added: number, modified: number, removed: number}>}
 */
export async function syncTransactions(accessToken, plaidItemId, userId, cursor = null) {
  console.log(`Starting transaction sync for item ${plaidItemId}, cursor: ${cursor || 'initial'}`);

  let hasMore = true;
  let nextCursor = cursor;
  let addedCount = 0;
  let modifiedCount = 0;
  let removedCount = 0;

  // Mark as syncing
  await supabase
    .from('plaid_items')
    .update({ sync_status: 'syncing' })
    .eq('plaid_item_id', plaidItemId);

  try {
    while (hasMore) {
      const response = await plaidClient.transactionsSync({
        access_token: accessToken,
        cursor: nextCursor,
      });

      // plaid-fetch returns the data directly, not wrapped in .data
      const { added, modified, removed, next_cursor, has_more } = response;

      // Process added transactions
      if (added.length > 0) {
        await upsertTransactions(added, userId, plaidItemId);
        addedCount += added.length;
      }

      // Process modified transactions
      if (modified.length > 0) {
        await upsertTransactions(modified, userId, plaidItemId);
        modifiedCount += modified.length;
      }

      // Process removed transactions (mark as deleted)
      if (removed.length > 0) {
        await markTransactionsDeleted(removed.map(t => t.transaction_id));
        removedCount += removed.length;
      }

      nextCursor = next_cursor;
      hasMore = has_more;

      console.log(`Synced batch - added: ${added.length}, modified: ${modified.length}, removed: ${removed.length}`);
    }

    // Update sync cursor and status
    await updateSyncStatus(plaidItemId, nextCursor, 'completed');

    console.log(`Sync complete for item ${plaidItemId} - Total: +${addedCount}, ~${modifiedCount}, -${removedCount}`);

    return { added: addedCount, modified: modifiedCount, removed: removedCount };

  } catch (error) {
    console.error('Transaction sync error:', error);
    
    // If it's a Plaid API error, try to get the response body
    if (error.response && error.response.body) {
      try {
        const errorBody = await error.response.text();
        console.error('Plaid API error details:', errorBody);
        
        // Try to parse as JSON for structured error info
        try {
          const errorData = JSON.parse(errorBody);
          console.error('Parsed error:', errorData);
        } catch (parseError) {
          console.error('Could not parse error response as JSON');
        }
      } catch (bodyError) {
        console.error('Could not read error response body:', bodyError);
      }
    }
    
    // Mark sync as failed
    await supabase
      .from('plaid_items')
      .update({ sync_status: 'failed' })
      .eq('plaid_item_id', plaidItemId);
    
    throw error;
  }
}

/**
 * Upsert transactions into database
 */
async function upsertTransactions(transactions, userId, plaidItemId) {
  // Get account mapping (plaid_account_id -> account UUID)
  const plaidAccountIds = [...new Set(transactions.map(t => t.account_id))];
  
  const { data: accounts, error: accountError } = await supabase
    .from('plaid_accounts')
    .select('id, plaid_account_id')
    .eq('plaid_item_id', plaidItemId)
    .in('plaid_account_id', plaidAccountIds);

  if (accountError) {
    console.error('Error fetching accounts:', accountError);
    throw accountError;
  }

  const accountMap = new Map(accounts.map(a => [a.plaid_account_id, a.id]));

  // Transform Plaid transactions to our schema
  const transactionsToUpsert = transactions.map(t => ({
    user_id: userId,
    account_id: accountMap.get(t.account_id),
    plaid_transaction_id: t.transaction_id,
    amount: t.amount,
    date: t.date,
    description: t.name,
    merchant_name: t.merchant_name || null,
    merchant_logo: t.logo_url || null,
    payment_channel: t.payment_channel || null,
    pending_transaction_id: t.pending_transaction_id || null,
    primary_category: t.personal_finance_category?.primary || null,
    detailed_category: t.personal_finance_category?.detailed || null,
    transaction_type: t.transaction_type || null,
    pending: t.pending,
    updated_at: new Date().toISOString()
  }));

  // Upsert transactions (insert or update on conflict)
  const { error: upsertError } = await supabase
    .from('plaid_transactions')
    .upsert(transactionsToUpsert, {
      onConflict: 'plaid_transaction_id',
      ignoreDuplicates: false
    });

  if (upsertError) {
    console.error('Error upserting transactions:', upsertError);
    throw upsertError;
  }

  console.log(`Upserted ${transactionsToUpsert.length} transactions`);
}

/**
 * Mark transactions as deleted (soft delete)
 */
async function markTransactionsDeleted(transactionIds) {
  const { error } = await supabase
    .from('plaid_transactions')
    .update({
      deleted: true,
      deleted_at: new Date().toISOString()
    })
    .in('plaid_transaction_id', transactionIds);

  if (error) {
    console.error('Error marking transactions as deleted:', error);
    throw error;
  }

  console.log(`Marked ${transactionIds.length} transactions as deleted`);
}