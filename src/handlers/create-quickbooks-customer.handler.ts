import { quickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

export interface CustomerAddressInput {
  line1?: string;
  line2?: string;
  line3?: string;
  line4?: string;
  city?: string;
  country_sub_division_code?: string;
  postal_code?: string;
  country?: string;
}

export interface CreateCustomerInput {
  customer?: Record<string, any>;
  display_name?: string;
  company_name?: string;
  given_name?: string;
  family_name?: string;
  primary_email?: string;
  primary_phone?: string;
  mobile_phone?: string;
  fax?: string;
  web_addr?: string;
  currency_ref?: string;
  active?: boolean;
  bill_addr?: CustomerAddressInput;
  ship_addr?: CustomerAddressInput;
  notes?: string;
}

function buildAddressPayload(address?: CustomerAddressInput): Record<string, any> | undefined {
  if (!address) return undefined;
  const payload: Record<string, any> = {};
  if (address.line1) payload.Line1 = address.line1;
  if (address.line2) payload.Line2 = address.line2;
  if (address.line3) payload.Line3 = address.line3;
  if (address.line4) payload.Line4 = address.line4;
  if (address.city) payload.City = address.city;
  if (address.country_sub_division_code) payload.CountrySubDivisionCode = address.country_sub_division_code;
  if (address.postal_code) payload.PostalCode = address.postal_code;
  if (address.country) payload.Country = address.country;
  return Object.keys(payload).length ? payload : undefined;
}

function buildCustomerPayload(data: CreateCustomerInput): Record<string, any> {
  const payload: Record<string, any> = {};

  if (data.customer && typeof data.customer === "object") {
    Object.assign(payload, data.customer);
  }

  const derivedDisplayName = data.display_name || data.company_name || [data.given_name, data.family_name].filter(Boolean).join(" ").trim();

  if (derivedDisplayName) payload.DisplayName = derivedDisplayName;
  if (data.company_name) payload.CompanyName = data.company_name;
  if (data.given_name) payload.GivenName = data.given_name;
  if (data.family_name) payload.FamilyName = data.family_name;
  if (data.primary_email) payload.PrimaryEmailAddr = { Address: data.primary_email };
  if (data.primary_phone) payload.PrimaryPhone = { FreeFormNumber: data.primary_phone };
  if (data.mobile_phone) payload.Mobile = { FreeFormNumber: data.mobile_phone };
  if (data.fax) payload.Fax = { FreeFormNumber: data.fax };
  if (data.web_addr) payload.WebAddr = { URI: data.web_addr };
  if (data.currency_ref) payload.CurrencyRef = { value: data.currency_ref };
  if (data.active !== undefined) payload.Active = data.active;
  if (data.notes) payload.Notes = data.notes;

  const billAddr = buildAddressPayload(data.bill_addr);
  if (billAddr) payload.BillAddr = billAddr;
  const shipAddr = buildAddressPayload(data.ship_addr);
  if (shipAddr) payload.ShipAddr = shipAddr;

  return payload;
}

export async function createQuickbooksCustomer(customerData: CreateCustomerInput | Record<string, any>): Promise<ToolResponse<any>> {
  try {
    await quickbooksClient.authenticate();
    const quickbooks = quickbooksClient.getQuickbooks();
    const payload = buildCustomerPayload(customerData as CreateCustomerInput);

    if (!payload.DisplayName) {
      return { result: null, isError: true, error: "display_name, company_name, or given_name/family_name is required" };
    }

    return new Promise((resolve) => {
      quickbooks.createCustomer(payload, (err: any, customer: any) => {
        if (err) {
          resolve({ result: null, isError: true, error: formatError(err) });
        } else {
          resolve({ result: customer, isError: false, error: null });
        }
      });
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
