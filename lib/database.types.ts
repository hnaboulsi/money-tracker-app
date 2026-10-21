export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      sync_match_reviews: {
        Row: {
          id: string;
          account_id: string;
          source_id: string;
          date: string;
          amount_cents: number;
          description: string;
          pending: boolean;
          candidate_ids: string[];
          status: string;
          transaction_id: string | null;
          original: Json | null;
          created_at: string;
          resolved_at: string | null;
        };
        Insert: {
          id?: string;
          account_id: string;
          source_id: string;
          date: string;
          amount_cents: number;
          description?: string;
          pending?: boolean;
          candidate_ids: string[];
          status?: string;
          transaction_id?: string | null;
          original?: Json | null;
          created_at?: string;
          resolved_at?: string | null;
        };
        Update: {
          account_id?: string;
          source_id?: string;
          date?: string;
          amount_cents?: number;
          description?: string;
          pending?: boolean;
          candidate_ids?: string[];
          status?: string;
          transaction_id?: string | null;
          original?: Json | null;
          resolved_at?: string | null;
        };
        Relationships: [];
      };
      reimbursement_links: {
        Row: { id: string; deposit_id: string; purchase_id: string; amount_cents: number };
        Insert: { id?: string; deposit_id: string; purchase_id: string; amount_cents: number };
        Update: { id?: string; deposit_id?: string; purchase_id?: string; amount_cents?: number };
        Relationships: [
          {
            foreignKeyName: "reimbursement_links_deposit_id_fkey";
            columns: ["deposit_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reimbursement_links_purchase_id_fkey";
            columns: ["purchase_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      transaction_allocations: {
        Row: {
          id: string;
          transaction_id: string;
          position: number;
          category: string;
          amount_cents: number;
          description: string;
        };
        Insert: {
          id?: string;
          transaction_id: string;
          position: number;
          category: string;
          amount_cents: number;
          description?: string;
        };
        Update: {
          id?: string;
          transaction_id?: string;
          position?: number;
          category?: string;
          amount_cents?: number;
          description?: string;
        };
        Relationships: [
          {
            foreignKeyName: "transaction_allocations_transaction_id_fkey";
            columns: ["transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      travel_credits: {
        Row: {
          id: string;
          issuer: string;
          owner: string;
          document: string;
          kind: string;
          amount_cents: number;
          cost_cents: number | null;
          issued_on: string | null;
          expires_on: string | null;
          from_flight_id: string | null;
          memo: string;
          created_at: string;
          type: string;
          name: string;
          restrictions: string;
          transaction_id: string | null;
          trip_id: string | null;
          expiry_status: string;
          card_id: string | null;
        };
        Insert: {
          id?: string;
          issuer: string;
          owner?: string;
          document?: string;
          kind: string;
          amount_cents: number;
          cost_cents?: number | null;
          issued_on?: string | null;
          expires_on?: string | null;
          from_flight_id?: string | null;
          memo?: string;
          created_at?: string;
          type?: string;
          name?: string;
          restrictions?: string;
          transaction_id?: string | null;
          trip_id?: string | null;
          expiry_status?: string;
          card_id?: string | null;
        };
        Update: {
          id?: string;
          issuer?: string;
          owner?: string;
          document?: string;
          kind?: string;
          amount_cents?: number;
          cost_cents?: number | null;
          issued_on?: string | null;
          expires_on?: string | null;
          from_flight_id?: string | null;
          memo?: string;
          created_at?: string;
          type?: string;
          name?: string;
          restrictions?: string;
          transaction_id?: string | null;
          trip_id?: string | null;
          expiry_status?: string;
          card_id?: string | null;
        };
        Relationships: [];
      };
      travel_credit_uses: {
        Row: {
          id: string;
          credit_id: string;
          flight_id: string | null;
          amount_cents: number;
          used_on: string | null;
          memo: string;
          created_at: string;
          trip_id: string | null;
          transaction_id: string | null;
          avoidable_premium_cents: number | null;
          expense_category: string | null;
        };
        Insert: {
          id?: string;
          credit_id: string;
          flight_id?: string | null;
          amount_cents: number;
          used_on?: string | null;
          memo?: string;
          created_at?: string;
          trip_id?: string | null;
          transaction_id?: string | null;
          avoidable_premium_cents?: number | null;
          expense_category?: string | null;
        };
        Update: {
          id?: string;
          credit_id?: string;
          flight_id?: string | null;
          amount_cents?: number;
          used_on?: string | null;
          memo?: string;
          created_at?: string;
          trip_id?: string | null;
          transaction_id?: string | null;
          avoidable_premium_cents?: number | null;
          expense_category?: string | null;
        };
        Relationships: [];
      };
      trips: {
        Row: {
          id: string;
          name: string;
          destination: string;
          starts_on: string | null;
          ends_on: string | null;
          cancelled: boolean;
          memo: string;
          transaction_ids: string[];
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          destination?: string;
          starts_on?: string | null;
          ends_on?: string | null;
          cancelled?: boolean;
          memo?: string;
          transaction_ids?: string[];
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          destination?: string;
          starts_on?: string | null;
          ends_on?: string | null;
          cancelled?: boolean;
          memo?: string;
          transaction_ids?: string[];
          created_at?: string;
        };
        Relationships: [];
      };
      trip_items: {
        Row: {
          id: string;
          trip_id: string;
          kind: string;
          title: string;
          starts_on: string;
          start_time: string | null;
          ends_on: string | null;
          confirmation: string;
          address: string;
          memo: string;
          cash_cents: number | null;
          points: number | null;
          program: string;
          transaction_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          trip_id: string;
          kind: string;
          title: string;
          starts_on: string;
          start_time?: string | null;
          ends_on?: string | null;
          confirmation?: string;
          address?: string;
          memo?: string;
          cash_cents?: number | null;
          points?: number | null;
          program?: string;
          transaction_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          trip_id?: string;
          kind?: string;
          title?: string;
          starts_on?: string;
          start_time?: string | null;
          ends_on?: string | null;
          confirmation?: string;
          address?: string;
          memo?: string;
          cash_cents?: number | null;
          points?: number | null;
          program?: string;
          transaction_id?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          id: string;
          created_at: string;
          name: string;
          amount_cents: number;
          interval: string;
          match: string;
          cancelled_on: string | null;
        };
        Insert: {
          id?: string;
          created_at?: string;
          name: string;
          amount_cents: number;
          interval: string;
          match?: string;
          cancelled_on?: string | null;
        };
        Update: {
          id?: string;
          created_at?: string;
          name?: string;
          amount_cents?: number;
          interval?: string;
          match?: string;
          cancelled_on?: string | null;
        };
        Relationships: [];
      };
      card_statements: {
        Row: {
          id: string;
          created_at: string;
          account_id: string;
          closes_on: string;
          due_on: string;
          balance_cents: number;
          autopay: string;
          memo: string;
        };
        Insert: {
          id?: string;
          created_at?: string;
          account_id: string;
          closes_on: string;
          due_on: string;
          balance_cents: number;
          autopay?: string;
          memo?: string;
        };
        Update: {
          id?: string;
          created_at?: string;
          account_id?: string;
          closes_on?: string;
          due_on?: string;
          balance_cents?: number;
          autopay?: string;
          memo?: string;
        };
        Relationships: [];
      };
      card_payments: {
        Row: {
          id: string;
          created_at: string;
          statement_id: string;
          amount_cents: number;
          scheduled_on: string;
          scheduled: boolean;
          funding_account_id: string | null;
          card_transaction_id: string | null;
          bank_transaction_id: string | null;
          memo: string;
        };
        Insert: {
          id?: string;
          created_at?: string;
          statement_id: string;
          amount_cents: number;
          scheduled_on: string;
          scheduled?: boolean;
          funding_account_id?: string | null;
          card_transaction_id?: string | null;
          bank_transaction_id?: string | null;
          memo?: string;
        };
        Update: {
          id?: string;
          created_at?: string;
          statement_id?: string;
          amount_cents?: number;
          scheduled_on?: string;
          scheduled?: boolean;
          funding_account_id?: string | null;
          card_transaction_id?: string | null;
          bank_transaction_id?: string | null;
          memo?: string;
        };
        Relationships: [];
      };

      deleted_sources: {
        Row: { account_id: string; source_hash: string };
        Insert: { account_id: string; source_hash: string };
        Update: { account_id?: string; source_hash?: string };
        Relationships: [];
      };
      app_settings: {
        Row: { id: boolean; refunds_in_purchase_month: boolean; show_completed_followups: boolean };
        Insert: {
          id?: boolean;
          refunds_in_purchase_month?: boolean;
          show_completed_followups?: boolean;
        };
        Update: {
          id?: boolean;
          refunds_in_purchase_month?: boolean;
          show_completed_followups?: boolean;
        };
        Relationships: [];
      };
      followups: {
        Row: {
          refund_kind: string;
          id: string;
          created_at: string;
          purchase_id: string;
          credit_id: string | null;
          expected_cents: number;
          due_on: string;
          memo: string;
          closed: boolean;
        };
        Insert: {
          refund_kind?: string;
          id?: string;
          created_at?: string;
          purchase_id: string;
          credit_id?: string | null;
          expected_cents: number;
          due_on: string;
          memo?: string;
          closed?: boolean;
        };
        Update: {
          refund_kind?: string;
          id?: string;
          created_at?: string;
          purchase_id?: string;
          credit_id?: string | null;
          expected_cents?: number;
          due_on?: string;
          memo?: string;
          closed?: boolean;
        };
        Relationships: [];
      };

      accounts: {
        Row: {
          balance_at: string | null;
          balance_cents: number | null;
          created_at: string;
          csv_mapping: Json | null;
          flip_balance: boolean;
          externally_paid: boolean;
          hidden: boolean;
          id: string;
          include_pending: boolean;
          kind: string;
          last4: string | null;
          name: string;
          simplefin_id: string | null;
          sync_start: string | null;
        };
        ComputedFields: never;
        Insert: {
          balance_at?: string | null;
          balance_cents?: number | null;
          created_at?: string;
          csv_mapping?: Json | null;
          flip_balance?: boolean;
          externally_paid?: boolean;
          hidden?: boolean;
          id?: string;
          include_pending?: boolean;
          kind?: string;
          last4?: string | null;
          name: string;
          simplefin_id?: string | null;
          sync_start?: string | null;
        };
        Update: {
          balance_at?: string | null;
          balance_cents?: number | null;
          created_at?: string;
          csv_mapping?: Json | null;
          flip_balance?: boolean;
          externally_paid?: boolean;
          hidden?: boolean;
          id?: string;
          include_pending?: boolean;
          kind?: string;
          last4?: string | null;
          name?: string;
          simplefin_id?: string | null;
          sync_start?: string | null;
        };
        Relationships: [];
      };
      app_owner: {
        Row: {
          id: string;
        };
        ComputedFields: never;
        Insert: {
          id: string;
        };
        Update: {
          id?: string;
        };
        Relationships: [];
      };
      archive: {
        Row: {
          archived_at: string;
          id: string;
          row: NonNullable<Json>;
          table_name: string;
          deleted_txid: number | null;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string;
          id?: string;
          row: NonNullable<Json>;
          table_name: string;
        };
        Update: {
          archived_at?: string;
          id?: string;
          row?: NonNullable<Json>;
          table_name?: string;
        };
        Relationships: [];
      };
      card_credits: {
        Row: {
          memo: string;
          amount_cents: number;
          card_id: string;
          created_at: string;
          id: string;
          name: string;
          period: string;
          resets: string;
        };
        ComputedFields: never;
        Insert: {
          memo?: string;
          amount_cents: number;
          card_id: string;
          created_at?: string;
          id?: string;
          name: string;
          period: string;
          resets?: string;
        };
        Update: {
          memo?: string;
          amount_cents?: number;
          card_id?: string;
          created_at?: string;
          id?: string;
          name?: string;
          period?: string;
          resets?: string;
        };
        Relationships: [
          {
            foreignKeyName: "card_credits_card_id_fkey";
            columns: ["card_id"];
            isOneToOne: false;
            referencedRelation: "cards";
            referencedColumns: ["id"];
          },
        ];
      };
      cards: {
        Row: {
          color: string;
          account_id: string | null;
          annual_fee_cents: number | null;
          closed_on: string | null;
          created_at: string;
          fee_date: string | null;
          id: string;
          name: string;
          open_date: string | null;
          memo: string;
          bonus_points: number | null;
          bonus_program: string;
          bonus_on: string | null;
          bonus_min_spend_cents: number | null;
          bonus_deadline: string | null;
        };
        ComputedFields: never;
        Insert: {
          color?: string;
          account_id?: string | null;
          annual_fee_cents?: number | null;
          closed_on?: string | null;
          created_at?: string;
          fee_date?: string | null;
          id?: string;
          name: string;
          open_date?: string | null;
          memo?: string;
          bonus_points?: number | null;
          bonus_program?: string;
          bonus_on?: string | null;
          bonus_min_spend_cents?: number | null;
          bonus_deadline?: string | null;
        };
        Update: {
          color?: string;
          account_id?: string | null;
          annual_fee_cents?: number | null;
          closed_on?: string | null;
          created_at?: string;
          fee_date?: string | null;
          id?: string;
          name?: string;
          open_date?: string | null;
          memo?: string;
          bonus_points?: number | null;
          bonus_program?: string;
          bonus_on?: string | null;
          bonus_min_spend_cents?: number | null;
          bonus_deadline?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "cards_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cards_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      credit_uses: {
        Row: {
          amount_cents: number;
          created_at: string;
          credit_id: string;
          date: string;
          id: string;
          transaction_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          credit_id: string;
          date: string;
          id?: string;
          transaction_id?: string | null;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          credit_id?: string;
          date?: string;
          id?: string;
          transaction_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "credit_uses_credit_id_fkey";
            columns: ["credit_id"];
            isOneToOne: false;
            referencedRelation: "card_credits";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "credit_uses_transaction_id_fkey";
            columns: ["transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      holdings: {
        Row: {
          account_id: string;
          cost_basis_cents: number | null;
          created_at: string;
          description: string;
          id: string;
          market_value_cents: number | null;
          shares: number | null;
          source: string;
          source_id: string | null;
          symbol: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          cost_basis_cents?: number | null;
          created_at?: string;
          description?: string;
          id?: string;
          market_value_cents?: number | null;
          shares?: number | null;
          source?: string;
          source_id?: string | null;
          symbol?: string;
          updated_at?: string;
        };
        Update: {
          account_id?: string;
          cost_basis_cents?: number | null;
          created_at?: string;
          description?: string;
          id?: string;
          market_value_cents?: number | null;
          shares?: number | null;
          source?: string;
          source_id?: string | null;
          symbol?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "holdings_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "holdings_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      flights: {
        Row: {
          cash_cents: number;
          cabin: string | null;
          kind: string;
          fare_cents: number | null;
          extras_cents: number;
          my_cost_cents: number | null;
          rebooked_from: string | null;
          trip_id: string | null;
          created_at: string;
          credits_used: string;
          airlines: string;
          date: string;
          id: string;
          memo: string;
          passengers: string;
          points: number | null;
          program: string;
          refs: string;
          refunded_cents: number;
          route: string;
          status: string;
          transaction_ids: string[];
          needs_review: boolean;
          verified: boolean;
        };
        ComputedFields: never;
        Insert: {
          cash_cents?: number;
          cabin?: string | null;
          kind?: string;
          fare_cents?: number | null;
          extras_cents?: number;
          my_cost_cents?: number | null;
          rebooked_from?: string | null;
          trip_id?: string | null;
          created_at?: string;
          credits_used?: string;
          airlines?: string;
          date: string;
          id?: string;
          memo?: string;
          passengers?: string;
          points?: number | null;
          program?: string;
          refs?: string;
          refunded_cents?: number;
          route: string;
          status?: string;
          transaction_ids?: string[];
          needs_review?: boolean;
          verified?: boolean;
        };
        Update: {
          cash_cents?: number;
          cabin?: string | null;
          kind?: string;
          fare_cents?: number | null;
          extras_cents?: number;
          my_cost_cents?: number | null;
          rebooked_from?: string | null;
          trip_id?: string | null;
          created_at?: string;
          credits_used?: string;
          airlines?: string;
          date?: string;
          id?: string;
          memo?: string;
          passengers?: string;
          points?: number | null;
          program?: string;
          refs?: string;
          refunded_cents?: number;
          route?: string;
          status?: string;
          transaction_ids?: string[];
          needs_review?: boolean;
          verified?: boolean;
        };
        Relationships: [];
      };
      inquiries: {
        Row: {
          bureau: string;
          card_id: string | null;
          card_name: string | null;
          created_at: string;
          date: string;
          id: string;
          memo: string;
        };
        ComputedFields: never;
        Insert: {
          bureau: string;
          card_id?: string | null;
          card_name?: string | null;
          created_at?: string;
          date: string;
          id?: string;
          memo?: string;
        };
        Update: {
          bureau?: string;
          card_id?: string | null;
          card_name?: string | null;
          created_at?: string;
          date?: string;
          id?: string;
          memo?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inquiries_card_id_fkey";
            columns: ["card_id"];
            isOneToOne: false;
            referencedRelation: "cards";
            referencedColumns: ["id"];
          },
        ];
      };
      ious: {
        Row: {
          is_settlement: boolean;
          settlement_for: string | null;
          amount_cents: number;
          created_at: string;
          date: string;
          id: string;
          memo: string;
          person_id: string;
          transaction_id: string | null;
          payment_id: string | null;
          pledge: boolean;
          cash: boolean;
        };
        ComputedFields: never;
        Insert: {
          is_settlement?: boolean;
          settlement_for?: string | null;
          amount_cents: number;
          created_at?: string;
          date: string;
          id?: string;
          memo?: string;
          person_id: string;
          transaction_id?: string | null;
          payment_id?: string | null;
          pledge?: boolean;
          cash?: boolean;
        };
        Update: {
          is_settlement?: boolean;
          settlement_for?: string | null;
          amount_cents?: number;
          created_at?: string;
          date?: string;
          id?: string;
          memo?: string;
          person_id?: string;
          transaction_id?: string | null;
          payment_id?: string | null;
          pledge?: boolean;
          cash?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "ious_person_id_fkey";
            columns: ["person_id"];
            isOneToOne: false;
            referencedRelation: "people";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ious_person_id_fkey";
            columns: ["person_id"];
            isOneToOne: false;
            referencedRelation: "person_balances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ious_payment_id_fkey";
            columns: ["payment_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ious_transaction_id_fkey";
            columns: ["transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      change_log: {
        Row: {
          args: NonNullable<Json>;
          before: Json | null;
          applied_at: string | null;
          created_at: string;
          id: string;
          result_id: string | null;
          status: string;
          summary: string;
          tool: string;
        };
        ComputedFields: never;
        Insert: {
          args: NonNullable<Json>;
          before?: Json | null;
          applied_at?: string | null;
          created_at?: string;
          id?: string;
          result_id?: string | null;
          status?: string;
          summary: string;
          tool: string;
        };
        Update: {
          args?: NonNullable<Json>;
          before?: Json | null;
          applied_at?: string | null;
          created_at?: string;
          id?: string;
          result_id?: string | null;
          status?: string;
          summary?: string;
          tool?: string;
        };
        Relationships: [];
      };
      people: {
        Row: {
          settled_at: string | null;
          created_at: string;
          id: string;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          settled_at?: string | null;
          created_at?: string;
          id?: string;
          name: string;
        };
        Update: {
          settled_at?: string | null;
          created_at?: string;
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
      points_programs: {
        Row: {
          balance: number;
          balance_updated_at: string;
          created_at: string;
          expires_on: string | null;
          id: string;
          memo: string;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          balance?: number;
          balance_updated_at?: string;
          created_at?: string;
          expires_on?: string | null;
          id?: string;
          memo?: string;
          name: string;
        };
        Update: {
          balance?: number;
          balance_updated_at?: string;
          created_at?: string;
          expires_on?: string | null;
          id?: string;
          memo?: string;
          name?: string;
        };
        Relationships: [];
      };
      sync_attempts: {
        Row: {
          id: string;
          trigger: "manual" | "automatic" | "mcp";
          account_id: string | null;
          started_at: string;
          expires_at: string | null;
          finished_at: string | null;
          outcome:
            | "running"
            | "completed"
            | "partial"
            | "failed"
            | "timed_out"
            | "interrupted"
            | "busy"
            | "cooldown";
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      sync_runs: {
        Row: {
          created_at: string;
          error: string | null;
          feed_accounts: Json | null;
          full_feed_ids: string[] | null;
          id: string;
          inserted: number;
          merged: number;
          ok: boolean;
          recent_ok: boolean | null;
          balance_drift: Json | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          error?: string | null;
          feed_accounts?: Json | null;
          full_feed_ids?: string[] | null;
          id?: string;
          inserted?: number;
          merged?: number;
          ok: boolean;
          recent_ok?: boolean | null;
          balance_drift?: Json | null;
        };
        Update: {
          created_at?: string;
          error?: string | null;
          feed_accounts?: Json | null;
          full_feed_ids?: string[] | null;
          id?: string;
          inserted?: number;
          merged?: number;
          ok?: boolean;
          recent_ok?: boolean | null;
          balance_drift?: Json | null;
        };
        Relationships: [];
      };
      sync_coverage: {
        Row: {
          account_id: string;
          requested_from: string;
          requested_through: string;
          coverage_from: string | null;
          coverage_through: string | null;
          oldest_returned: string | null;
          checked_at: string;
          request_error: string | null;
          backfill_from: string | null;
          backfill_through: string | null;
          backfill_checked_at: string | null;
          backfill_error: string | null;
          recent_from: string | null;
          recent_through: string | null;
          recent_success_at: string | null;
          recent_sweep_at: string | null;
        };
        Insert: {
          account_id: string;
          requested_from: string;
          requested_through: string;
          coverage_from?: string | null;
          coverage_through?: string | null;
          oldest_returned?: string | null;
          checked_at?: string;
          request_error?: string | null;
          backfill_from?: string | null;
          backfill_through?: string | null;
          backfill_checked_at?: string;
          backfill_error?: string | null;
          recent_from?: string | null;
          recent_through?: string | null;
          recent_success_at?: string | null;
          recent_sweep_at?: string | null;
        };
        Update: {
          account_id?: string;
          requested_from?: string;
          requested_through?: string;
          coverage_from?: string | null;
          coverage_through?: string | null;
          oldest_returned?: string | null;
          checked_at?: string;
          request_error?: string | null;
          backfill_from?: string | null;
          backfill_through?: string | null;
          backfill_checked_at?: string;
          backfill_error?: string | null;
          recent_from?: string | null;
          recent_through?: string | null;
          recent_success_at?: string | null;
          recent_sweep_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "sync_coverage_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: true;
            referencedRelation: "accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      sync_coverage_gaps: {
        Row: {
          id: string;
          account_id: string;
          gap_from: string;
          gap_through: string;
          reason: string;
          needs_statement: boolean;
          backfill_before: string;
          created_at: string;
          last_attempt_at: string | null;
          resolved_at: string | null;
        };
        Insert: {
          id?: string;
          account_id: string;
          gap_from: string;
          gap_through: string;
          reason: string;
          needs_statement?: boolean;
          backfill_before: string;
          created_at?: string;
          last_attempt_at?: string | null;
          resolved_at?: string | null;
        };
        Update: {
          id?: string;
          account_id?: string;
          gap_from?: string;
          gap_through?: string;
          reason?: string;
          needs_statement?: boolean;
          backfill_before?: string;
          created_at?: string;
          last_attempt_at?: string | null;
          resolved_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "sync_coverage_gaps_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      transactions: {
        Row: {
          display_name: string;
          bank_observed: { date: string; amount_cents: number; description: string } | null;
          tags: string[] | null;
          spending_type: string;
          account_id: string;
          amount_cents: number;
          category: string | null;
          created_at: string;
          date: string;
          description: string | null;
          id: string;
          manual_date: string | null;
          matched_at: string | null;
          memo: string;
          note: string | null;
          pending: boolean;
          refund_of: string | null;
          refund_kind: string | null;
          search: string | null;
          source: string;
          source_id: string | null;
          stale: boolean;
        };
        ComputedFields: never;
        Insert: {
          bank_observed?: { date: string; amount_cents: number; description: string } | null;
          tags?: string[] | null;
          spending_type?: string;
          account_id: string;
          amount_cents: number;
          category?: string | null;
          created_at?: string;
          date: string;
          description?: string | null;
          id?: string;
          manual_date?: string | null;
          matched_at?: string | null;
          memo: string;
          note?: string | null;
          pending?: boolean;
          refund_of?: string | null;
          refund_kind?: string | null;
          search?: never;
          source?: string;
          source_id?: string | null;
          stale?: boolean;
        };
        Update: {
          bank_observed?: { date: string; amount_cents: number; description: string } | null;
          tags?: string[] | null;
          spending_type?: string;
          account_id?: string;
          amount_cents?: number;
          category?: string | null;
          created_at?: string;
          date?: string;
          description?: string | null;
          id?: string;
          manual_date?: string | null;
          matched_at?: string | null;
          memo?: string;
          note?: string | null;
          pending?: boolean;
          refund_of?: string | null;
          refund_kind?: string | null;
          search?: never;
          source?: string;
          source_id?: string | null;
          stale?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "transactions_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_refund_of_fkey";
            columns: ["refund_of"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      investment_snapshots: {
        Row: {
          id: string;
          account_id: string;
          date: string;
          value_cents: number;
          fetched_at: string;
          source: string;
          estimated: boolean;
        };
        Insert: {
          id?: string;
          account_id: string;
          date: string;
          value_cents: number;
          fetched_at: string;
          source?: string;
          estimated?: boolean;
        };
        Update: {
          id?: string;
          account_id?: string;
          date?: string;
          value_cents?: number;
          fetched_at?: string;
          source?: string;
          estimated?: boolean;
        };
        Relationships: [];
      };
    };
    Views: {
      travel_credit_status: {
        Row: {
          id: string;
          issuer: string;
          owner: string;
          document: string;
          kind: string;
          amount_cents: number;
          cost_cents: number | null;
          issued_on: string | null;
          expires_on: string | null;
          from_flight_id: string | null;
          memo: string;
          created_at: string;
          type: string;
          name: string;
          restrictions: string;
          transaction_id: string | null;
          trip_id: string | null;
          used_cents: number;
          remaining_cents: number;
          expiry_status: string;
          usable_cents: number;
          card_id: string | null;
        };
        Relationships: [];
      };
      card_statement_status: {
        Row: {
          id: string;
          created_at: string;
          account_id: string;
          closes_on: string;
          due_on: string;
          balance_cents: number;
          autopay: string;
          memo: string;
          account_name: string;
          latest: boolean;
          paid_cents: number;
          scheduled_cents: number;
          planned_cents: number;
        };
        Relationships: [];
      };
      over_refunded_purchases: {
        Row: {
          id: string;
          date: string;
          memo: string;
          account_id: string;
          paid_cents: number;
          back_cents: number;
          credits: number;
        };
        Relationships: [];
      };
      uncategorized_transactions: {
        Row: Database["public"]["Tables"]["transactions"]["Row"];
        Relationships: [];
      };
      spending_entries: {
        Row: {
          id: string;
          date: string;
          memo: string;
          display_name: string;
          account_id: string;
          category: string;
          spent_cents: number;
          note: string | null;
          refund_of: string | null;
          entry_id: string;
          entry_kind: string;
          allocation_id: string | null;
          allocation_description: string | null;
        };
        Relationships: [];
      };
      category_counts: { Row: { category: string; n: number }; Relationships: [] };
      followup_receipt_links: {
        Row: {
          followup_id: string;
          transaction_id: string;
          credit_use_id: string | null;
          amount_cents: number;
        };
        Relationships: [];
      };
      followup_status: {
        Row: {
          refund_kind: string;
          id: string;
          created_at: string;
          purchase_id: string;
          credit_id: string | null;
          expected_cents: number;
          due_on: string;
          memo: string;
          closed: boolean;
          purchase_memo: string;
          purchase_account_id: string;
          purchase_date: string;
          received_cents: number;
        };
        Relationships: [];
      };

      account_balances: {
        Row: {
          balance_cents: number | null;
          balance_complete: boolean | null;
          balance_estimated: boolean | null;
          balance_source: string | null;
          hidden: boolean | null;
          id: string | null;
          kind: string | null;
          name: string | null;
        };
        ComputedFields: never;
        Insert: {
          balance_cents?: never;
          id?: string | null;
          kind?: string | null;
          name?: string | null;
        };
        Update: {
          balance_cents?: never;
          id?: string | null;
          kind?: string | null;
          name?: string | null;
        };
        Relationships: [];
      };
      holding_gains: {
        Row: {
          account_id: string | null;
          account_name: string | null;
          cost_basis_cents: number | null;
          created_at: string | null;
          description: string | null;
          gain_cents: number | null;
          gain_pct: number | null;
          id: string | null;
          market_value_cents: number | null;
          shares: number | null;
          source: string | null;
          source_id: string | null;
          symbol: string | null;
          updated_at: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "holdings_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "holdings_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      iou_status: {
        Row: {
          person_id: string | null;
          person: string | null;
          purchase_id: string | null;
          owed_cents: number | null;
          repaid_cents: number | null;
          status: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      person_balances: {
        Row: {
          settled_at: string | null;
          balance_cents: number | null;
          id: string | null;
          name: string | null;
          pledged_cents: number | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
    };
    Functions: {
      reserve_simplefin_request: {
        Args: { p_token: string; p_backfill: boolean };
        Returns: boolean;
      };
      resolve_sync_match: {
        Args: { p_review: string; p_candidate?: string | null };
        Returns: string;
      };
      dismiss_pending_sync_match: { Args: { p_review: string }; Returns: undefined };
      mark_empty_sync_window: {
        Args: {
          p_gap: string;
          p_statement: string;
          p_from: string;
          p_through: string;
          p_attempted: string;
        };
        Returns: undefined;
      };
      observe_simplefin_transactions: { Args: { p_rows: Json }; Returns: undefined };
      set_trip_transactions: {
        Args: { p_trip: string; p_add: string[]; p_remove: string[] };
        Returns: string[];
      };
      set_transaction_splits: {
        Args: { p_id: string; p_allocations: Json; p_before: Json; p_amount_cents: number };
        Returns: Json;
      };
      transactions_in_category: {
        Args: { p_category: string; p_uncategorized?: boolean };
        Returns: Database["public"]["Tables"]["transactions"]["Row"][];
        SetofOptions: { from: "*"; to: "transactions"; isOneToOne: false; isSetofReturn: true };
      };
      begin_sync_attempt: {
        Args: {
          p_token: string;
          p_trigger: "manual" | "automatic" | "mcp";
          p_account: string | null;
        };
        Returns: { outcome: string; retry_at: string }[];
      };
      defer_simplefin_requests: {
        Args: { p_token: string; p_retry_at: string };
        Returns: undefined;
      };
      read_sync_activity: { Args: Record<PropertyKey, never>; Returns: Json };
      finish_sync_attempt: { Args: { p_token: string; p_outcome: string }; Returns: undefined };
      assert_sync_lease: { Args: { p_token: string }; Returns: undefined };
      release_sync_lease: { Args: { p_token: string }; Returns: undefined };
      merge_categories_now: { Args: { p_sources: string[]; p_target: string }; Returns: undefined };

      edit_record_now: {
        Args: { p_table: string; p_id: string; p_patch: Json; p_before: Json };
        Returns: string;
      };
      log_and_apply: {
        Args: { p_fn: string; p_tool: string; p_args: Json; p_summary: string; p_before: Json };
        Returns: string;
      };
      undo_logged_change: { Args: { p_id: string }; Returns: number };
      edit_transactions_now: { Args: { p_changes: Json }; Returns: Json };
      bulk_transaction_action: {
        Args: {
          p_ids: string[];
          p_action: string;
          p_category?: string;
          p_tags?: string[];
          p_tag_mode?: string;
          p_confirm_delete?: boolean;
        };
        Returns: number;
      };
      add_transaction_atomic: { Args: { payload: Json }; Returns: string };
      apply_tracker_change: { Args: { change_id: string }; Returns: string };
      apply_removal: { Args: { change_id: string }; Returns: string };
      apply_repayment_change: { Args: { change_id: string }; Returns: string };
      apply_setting_change: { Args: { change_id: string }; Returns: string | null };
      remove_tracker_item: { Args: { kind: string; item_name: string }; Returns: string };
      apply_record_change: { Args: { change_id: string }; Returns: string };

      apply_payment_change: { Args: { change_id: string }; Returns: string };
      purge_archive: { Args: Record<PropertyKey, never>; Returns: number };
      add_inquiries: { Args: { rows: Json }; Returns: undefined };
      settle_person: {
        Args: {
          person: string;
          settlement_date: string;
          repayment?: string | null;
          expected_balance?: number | null;
          purchases?: string[] | null;
          amount?: number | null;
          memo?: string | null;
          cash?: boolean;
        };
        Returns: string | null;
      };
      reconcile_followup: { Args: { followup: string; receipt: string }; Returns: string };
      apply_review_change: { Args: { change_id: string }; Returns: string | null };
      unlink_followup_receipt: { Args: { followup: string; receipt: string }; Returns: undefined };
      check_allocations: { Args: { txn: string }; Returns: undefined };
      is_me: { Args: Record<PropertyKey, never>; Returns: boolean };
      restore_archived: { Args: { archive_id: string }; Returns: string };
      ledger_balances: {
        Args: { p_accounts: string[]; p_days?: number };
        Returns: {
          account_id: string;
          through: string;
          ledger_cents: number;
          pending_cents: number;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;
