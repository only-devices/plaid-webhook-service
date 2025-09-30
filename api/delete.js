import { supabase } from '../lib/supabase.js';
import { plaidClient } from '../lib/plaid-client.js';

/**
 * Vercel Edge Function: Delete Plaid items, accounts, and transactions
 * Supports multiple deletion scenarios based on provided parameters
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { item_id, account_id, user_id, preserve_user = false } = req.body;

    // Validate that at least one identifier is provided
    if (!item_id && !account_id && !user_id) {
      return res.status(400).json({ 
        error: 'At least one of item_id, account_id, or user_id is required' 
      });
    }

    console.log('Delete request received:', { 
      item_id, 
      account_id, 
      user_id,
      preserve_user
    });

    let result;

    if (user_id) {
      // Case 4: Delete by user_id
      result = await deleteByUserId(user_id, preserve_user);
    } else if (account_id) {
      // Case 3: Delete by account_id
      result = await deleteByAccountId(account_id);
    } else if (item_id) {
      // Case 2: Delete by item_id (with Plaid API call)
      result = await deleteByItemId(item_id);
    }

    return res.status(200).json({
      success: true,
      message: 'Deletion completed successfully',
      ...result
    });

  } catch (error) {
    console.error('Delete operation error:', error);
    
    return res.status(500).json({
      error: 'Delete operation failed',
      message: error.message
    });
  }
}


/**
 * Case 2: Delete by item_id (with Plaid API call)
 */
async function deleteByItemId(item_id) {
  console.log(`Deleting item ${item_id} with Plaid API call`);

  // Get the access_token for this item_id
  const { data: item, error: itemError } = await supabase
    .from('plaid_items')
    .select('plaid_access_token')
    .eq('plaid_item_id', item_id)
    .single();

  if (itemError) {
    throw new Error(`Item not found: ${itemError.message}`);
  }

  const access_token = item.plaid_access_token;

  try {
    // Call Plaid's item/remove API
    const plaidResponse = await plaidClient.itemRemove({
      access_token: access_token
    });

    console.log('Plaid item/remove successful:', plaidResponse.data);

    // If Plaid call succeeds, proceed with database deletions
    // First get all account IDs for this item to delete transactions
    const { data: accounts, error: accountsError } = await supabase
      .from('plaid_accounts')
      .select('id')
      .eq('plaid_item_id', item_id);

    if (accountsError) {
      throw new Error(`Failed to fetch accounts: ${accountsError.message}`);
    }

    const accountIds = accounts?.map(acc => acc.id) || [];

    // Delete transactions for all accounts of this item
    let transactionResult = { count: 0 };
    if (accountIds.length > 0) {
      transactionResult = await supabase
        .from('plaid_transactions')
        .delete({ count: 'exact' })
        .in('account_id', accountIds);
    }

    const accountResult = await supabase
      .from('plaid_accounts')
      .delete({ count: 'exact' })
      .eq('plaid_item_id', item_id);

    const itemResult = await supabase
      .from('plaid_items')
      .delete({ count: 'exact' })
      .eq('plaid_item_id', item_id);

    // Check for errors
    if (transactionResult.error) {
      throw new Error(`Failed to delete transactions: ${transactionResult.error.message}`);
    }
    if (accountResult.error) {
      throw new Error(`Failed to delete accounts: ${accountResult.error.message}`);
    }
    if (itemResult.error) {
      throw new Error(`Failed to delete item: ${itemResult.error.message}`);
    }

    return {
      plaid_removed: true,
      deleted_transactions: transactionResult.count || 0,
      deleted_accounts: accountResult.count || 0,
      deleted_items: itemResult.count || 0
    };

  } catch (plaidError) {
    console.error('Plaid item/remove failed:', plaidError);
    throw new Error(`Plaid API call failed: ${plaidError.message}`);
  }
}

/**
 * Case 3: Delete by account_id (skip Plaid API)
 */
async function deleteByAccountId(account_id) {
  console.log(`Deleting account ${account_id} and related transactions`);

  // First, get the item_id for this account
  const { data: account, error: accountError } = await supabase
    .from('plaid_accounts')
    .select('plaid_item_id')
    .eq('plaid_account_id', account_id)
    .single();

  if (accountError) {
    throw new Error(`Account not found: ${accountError.message}`);
  }

  const item_id = account.plaid_item_id;

  // Check how many accounts exist for this item_id
  const { data: allAccounts, error: countError } = await supabase
    .from('plaid_accounts')
    .select('plaid_account_id')
    .eq('plaid_item_id', item_id);

  if (countError) {
    throw new Error(`Failed to count accounts: ${countError.message}`);
  }

  const accountCount = allAccounts?.length || 0;
  console.log(`Found ${accountCount} accounts for item ${item_id}`);

  // If this is the only account for the item, run the full item removal process
  if (accountCount === 1) {
    console.log(`Only one account found for item ${item_id}, running full item removal`);
    return await deleteByItemId(item_id);
  }

  // Otherwise, just delete this specific account and its transactions
  const transactionResult = await supabase
    .from('plaid_transactions')
    .delete({ count: 'exact' })
    .eq('plaid_account_id', account_id);

  const accountResult = await supabase
    .from('plaid_accounts')
    .delete({ count: 'exact' })
    .eq('plaid_account_id', account_id);

  // Check for errors
  if (transactionResult.error) {
    throw new Error(`Failed to delete transactions: ${transactionResult.error.message}`);
  }
  if (accountResult.error) {
    throw new Error(`Failed to delete account: ${accountResult.error.message}`);
  }

  return {
    deleted_transactions: transactionResult.count || 0,
    deleted_accounts: accountResult.count || 0,
    note: 'Account-only deletion (item has other accounts)'
  };
}

/**
 * Case 4: Delete by user_id
 */
async function deleteByUserId(user_id, preserve_user = false) {
  console.log(`Deleting all data for user ${user_id}, preserve_user: ${preserve_user}`);

  // Get all items for this user with their access tokens
  const { data: items, error: itemsError } = await supabase
    .from('plaid_items')
    .select('plaid_item_id, plaid_access_token')
    .eq('user_id', user_id);

  if (itemsError) {
    throw new Error(`Failed to fetch user items: ${itemsError.message}`);
  }

  if (!items || items.length === 0) {
    console.log(`No items found for user ${user_id}`);
    
    // Still mark user as deleted if preserve_user is false
    if (!preserve_user) {
      const profileResult = await supabase
        .from('profiles')
        .update({ deleted: true })
        .eq('user_id', user_id);

      if (profileResult.error) {
        throw new Error(`Failed to mark user as deleted: ${profileResult.error.message}`);
      }
    }

    return {
      user_marked_deleted: !preserve_user,
      deleted_transactions: 0,
      deleted_accounts: 0,
      deleted_items: 0,
      plaid_items_removed: 0
    };
  }

  console.log(`Found ${items.length} items for user ${user_id}`);

  let totalTransactions = 0;
  let totalAccounts = 0;
  let totalItems = 0;
  let plaidItemsRemoved = 0;

  // Process each item individually to handle Plaid API calls
  for (const item of items) {
    const item_id = item.plaid_item_id;
    const access_token = item.plaid_access_token;

    try {
      // Call Plaid's item/remove API for each item
      const plaidResponse = await plaidClient.itemRemove({
        access_token: access_token
      });

      console.log(`Plaid item/remove successful for item ${item_id}:`, plaidResponse.data);
      plaidItemsRemoved++;

    } catch (plaidError) {
      console.error(`Plaid item/remove failed for item ${item_id}:`, plaidError);
      // Continue with database deletion even if Plaid call fails
    }

    // Delete accounts for this item
    const accountResult = await supabase
      .from('plaid_accounts')
      .delete({ count: 'exact' })
      .eq('plaid_item_id', item_id);

    if (accountResult.error) {
      throw new Error(`Failed to delete accounts for item ${item_id}: ${accountResult.error.message}`);
    }

    totalAccounts += accountResult.count || 0;
  }

  // Delete all transactions for this user (much simpler!)
  const transactionResult = await supabase
    .from('plaid_transactions')
    .delete({ count: 'exact' })
    .eq('user_id', user_id);

  if (transactionResult.error) {
    throw new Error(`Failed to delete transactions: ${transactionResult.error.message}`);
  }

  totalTransactions = transactionResult.count || 0;

  // Delete all items for this user
  const itemResult = await supabase
    .from('plaid_items')
    .delete({ count: 'exact' })
    .eq('user_id', user_id);

  if (itemResult.error) {
    throw new Error(`Failed to delete items: ${itemResult.error.message}`);
  }

  totalItems = itemResult.count || 0;

  // Mark user as deleted in profiles table only if preserve_user is false
  let userMarkedDeleted = false;
  if (!preserve_user) {
    const profileResult = await supabase
      .from('profiles')
      .update({ deleted: true })
      .eq('user_id', user_id);

    if (profileResult.error) {
      throw new Error(`Failed to mark user as deleted: ${profileResult.error.message}`);
    }
    userMarkedDeleted = true;
  }

  return {
    user_marked_deleted: userMarkedDeleted,
    deleted_transactions: totalTransactions,
    deleted_accounts: totalAccounts,
    deleted_items: totalItems,
    plaid_items_removed: plaidItemsRemoved,
    preserve_user: preserve_user
  };
}
