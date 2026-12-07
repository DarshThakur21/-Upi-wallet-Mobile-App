import { walletApi } from '../store/wallet';
import type { Allocation } from '../offline/protocol';
import type { Submission } from '../offline/store';

type Funding = {
  requestId: string;
  amountPaise: number;
  publicKey: string;
  proof: string;
  upiPin: string;
};

export const offlineApi = walletApi.injectEndpoints({
  endpoints: builder => ({
    offlineIssuer: builder.query<{ publicKey: string }, void>({
      query: () => '/transaction/offline/issuer',
      keepUnusedDataFor: 0,
    }),
    offlineFund: builder.mutation<Allocation, Funding>({
      query: body => ({ url: '/transaction/offline/allocations', method: 'POST', body }),
      invalidatesTags: ['Wallet'],
    }),
    offlineRevoke: builder.mutation<Allocation, { id: string; upiPin: string }>({
      query: ({ id, upiPin }) => ({ url: '/transaction/offline/allocations/' + id + '/revoke', method: 'POST', body: { upiPin } }),
      invalidatesTags: result => result?.status === 'CLOSED' ? ['Wallet'] : [],
    }),
    offlineSync: builder.mutation<Submission[], string[]>({
      query: packets => ({ url: '/transaction/offline/sync', method: 'POST', body: { packets } }),
      invalidatesTags: ['Wallet'],
    }),
  }),
});

