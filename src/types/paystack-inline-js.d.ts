/** The parts of Paystack's InlineJS we use. The package ships no types. */
declare module "@paystack/inline-js" {
  export interface ResumeCallbacks {
    /** The checkout form is showing. */
    onLoad?: (transaction: { id: number; customer: unknown; accessCode: string }) => void;
    onSuccess?: (transaction: { id: number; reference: string; message: string }) => void;
    /** The buyer closed the form. */
    onCancel?: () => void;
    /** The transaction could not be loaded. */
    onError?: (error: { message: string }) => void;
  }

  /** A transaction shown in the popup. */
  export interface PopupTransaction {
    getStatus(): { status: string | null; id?: string; errors?: unknown[] };
  }

  export default class PaystackPop {
    /** Open the popup for a transaction initialized on the server. */
    resumeTransaction(accessCode: string, callbacks?: ResumeCallbacks): PopupTransaction;
    /** Close the popup. Calls the transaction's onCancel. */
    cancelTransaction(transaction: PopupTransaction | string): void;
  }
}
