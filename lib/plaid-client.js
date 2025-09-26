import { Configuration, PlaidApi } from 'plaid-fetch';

const plaidEnvironments = {
  sandbox: 'https://sandbox.plaid.com',
  development: 'https://development.plaid.com', 
  production: 'https://production.plaid.com'
};

const configuration = new Configuration({
  basePath: plaidEnvironments[process.env.PLAID_ENV || 'sandbox'],
  headers: {
    'PLAID-CLIENT-ID': process.env.PLAID_CLIENT_ID,
    'PLAID-SECRET': process.env.PLAID_SECRET,
  },
});

export const plaidClient = new PlaidApi(configuration);