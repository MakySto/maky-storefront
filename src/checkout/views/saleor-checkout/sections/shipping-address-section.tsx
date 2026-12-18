"use client";

import { CheckoutHeading } from "@/checkout/views/saleor-checkout/checkout-heading";

import { type FC } from "react";
import { useTranslations } from "next-intl";
import { Label } from "@/ui/components/ui/label";
import { FormSelect, FieldError, AddressFields } from "../address-form-fields";
import { HybridAddressSelector } from "@/checkout/components/shipping-address";
import { countryOptions } from "@/checkout/lib/utils/locale";
import { useLocale } from "@/providers/locale-provider";
import type { CountryCode, AddressFragment } from "@/checkout/graphql";
import type { AddressField } from "@/checkout/components/address-form/types";

// =============================================================================
// Types
// =============================================================================

interface ShippingAddressSectionProps {
	// Auth state
	isAuthenticated: boolean;
	userAddresses: AddressFragment[];
	defaultAddressId?: string;

	// Address selection (logged-in users)
	selectedAddressId: string | null;
	onSelectAddress: (id: string | null) => void;
	showNewAddressForm: boolean;
	onShowNewAddressForm: (show: boolean) => void;

	// Address form (guests/new address)
	countryCode: CountryCode;
	onCountryChange: (code: string) => void;
	availableCountries: CountryCode[];
	formData: Record<string, string>;
	onFieldChange: (field: string, value: string) => void;
	errors: Record<string, string>;

	// Address field configuration (from useAddressFormUtils)
	orderedAddressFields: AddressField[];
	getFieldLabel: (field: AddressField) => string;
	isRequiredField: (field: AddressField) => boolean;
	/** The country's rules have loaded; until then no field is labelled optional. */
	rulesKnown?: boolean;
	countryAreaChoices?: Array<{ raw?: unknown; verbose?: unknown }>;

	/**
	 * Set when the saved address picked from the list has no phone number: the delivery phone is required, so the
	 * customer adds it here for this order. `countryCode` is the country of that address.
	 */
	savedAddressPhone?: { value: string; countryCode: CountryCode; onChange: (value: string) => void };
}

// =============================================================================
// Component
// =============================================================================

export const ShippingAddressSection: FC<ShippingAddressSectionProps> = ({
	isAuthenticated,
	userAddresses,
	defaultAddressId,
	selectedAddressId,
	onSelectAddress,
	showNewAddressForm,
	onShowNewAddressForm,
	countryCode,
	onCountryChange,
	availableCountries,
	formData,
	onFieldChange,
	errors,
	orderedAddressFields,
	getFieldLabel,
	isRequiredField,
	rulesKnown,
	countryAreaChoices,
	savedAddressPhone,
}) => {
	const t = useTranslations("checkout");
	const { locale } = useLocale();
	const hasAddresses = userAddresses.length > 0;
	const showAddressList = isAuthenticated && hasAddresses && !showNewAddressForm;

	return (
		<section className="border-border space-y-4 border-t pt-5 sm:pt-6">
			<CheckoutHeading>{t("info.shippingAddressTitle")}</CheckoutHeading>

			{showAddressList ? (
				<>
					<HybridAddressSelector
						addresses={userAddresses}
						selectedAddressId={selectedAddressId}
						onSelectAddress={onSelectAddress}
						defaultAddressId={defaultAddressId}
						emptyMessage={t("addressForm.noSavedAddressesHint")}
						addressType="SHIPPING"
						sheetTitle={t("addressForm.selectShippingAddressTitle")}
						onAddNew={() => onShowNewAddressForm(true)}
					/>
					{errors.address && <FieldError error={errors.address} />}
					{savedAddressPhone ? (
						<div className="space-y-3">
							<p className="text-muted-foreground text-sm">{t("addressForm.savedAddressPhoneNote")}</p>
							<AddressFields
								autoCompleteScope="shipping"
								orderedFields={["phone"]}
								getFieldLabel={getFieldLabel}
								isRequiredField={() => true}
								formData={{ phone: savedAddressPhone.value }}
								errors={errors}
								onFieldChange={(_field, value) => savedAddressPhone.onChange(value)}
								countryCode={savedAddressPhone.countryCode}
							/>
						</div>
					) : null}
				</>
			) : (
				<>
					{/* Back to saved addresses link (for logged-in users) */}
					{isAuthenticated && hasAddresses && showNewAddressForm && (
						<button
							type="button"
							onClick={() => onShowNewAddressForm(false)}
							className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-2 hover:no-underline"
						>
							← {t("addressForm.backToSavedAddresses")}
						</button>
					)}

					{/* Country selector */}
					<div className="space-y-2">
						<Label htmlFor="country" className="text-sm font-semibold">
							{t("addressForm.countryRegion")}
						</Label>
						<FormSelect
							id="country"
							value={countryCode}
							onChange={onCountryChange}
							placeholder={t("addressForm.selectCountry")}
							autoComplete="shipping country"
							options={countryOptions(availableCountries, locale)}
						/>
					</div>

					{/* Dynamic address fields */}
					<AddressFields
						autoCompleteScope="shipping"
						compactDelivery
						orderedFields={orderedAddressFields}
						getFieldLabel={getFieldLabel}
						isRequiredField={isRequiredField}
						rulesKnown={rulesKnown}
						formData={formData}
						errors={errors}
						onFieldChange={onFieldChange}
						countryAreaChoices={countryAreaChoices}
						countryCode={countryCode}
					/>
				</>
			)}
		</section>
	);
};
