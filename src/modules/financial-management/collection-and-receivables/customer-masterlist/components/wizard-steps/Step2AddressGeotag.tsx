"use client";

import * as React from "react";
import type { UseFormReturn } from "react-hook-form";
import { MapPin } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { CustomerFormValues } from "../../schemas/customerMasterlist.schema";
import {
  getPsgcCityOptions,
  getPsgcProvinceOptions,
  getPsgcRegionOptions,
  parseCoordsFromGoogleMapsUrl,
} from "../../utils/psgc";

interface Step2AddressGeotagProps {
  form: UseFormReturn<CustomerFormValues>;
}

function PsgcAddressFields({
  form,
  prefix,
  title,
}: {
  form: UseFormReturn<CustomerFormValues>;
  prefix: "registeredAddress" | "billingAddress";
  title: string;
}) {
  const regionCode = form.watch(`${prefix}.regionCode`);
  const provinceCode = form.watch(`${prefix}.provinceCode`);

  const regionOptions = React.useMemo(() => getPsgcRegionOptions(), []);
  const provinceOptions = React.useMemo(
    () => getPsgcProvinceOptions(regionCode),
    [regionCode],
  );
  const cityOptions = React.useMemo(
    () => getPsgcCityOptions(provinceCode),
    [provinceCode],
  );

  return (
    <div className="space-y-3 rounded-xl border bg-muted/15 p-4">
      <p className="text-xs font-semibold text-foreground">{title}</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField
          control={form.control}
          name={`${prefix}.regionCode`}
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Region (PSGC)</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={regionOptions}
                  value={field.value || undefined}
                  onValueChange={(code) => {
                    const found = regionOptions.find((r) => r.value === code);
                    field.onChange(code);
                    form.setValue(`${prefix}.regionName`, found?.name || "");
                    form.setValue(`${prefix}.provinceCode`, "");
                    form.setValue(`${prefix}.provinceName`, "");
                    form.setValue(`${prefix}.cityCode`, "");
                    form.setValue(`${prefix}.cityName`, "");
                  }}
                  placeholder="Select region..."
                  className="h-9 bg-background text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name={`${prefix}.provinceCode`}
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Province / District</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={provinceOptions}
                  value={field.value || undefined}
                  disabled={!regionCode}
                  onValueChange={(code) => {
                    const found = provinceOptions.find((p) => p.value === code);
                    field.onChange(code);
                    form.setValue(`${prefix}.provinceName`, found?.name || "");
                    form.setValue(`${prefix}.cityCode`, "");
                    form.setValue(`${prefix}.cityName`, "");
                  }}
                  placeholder={
                    regionCode ? "Select province..." : "Select region first"
                  }
                  className="h-9 bg-background text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name={`${prefix}.cityCode`}
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">City or Municipality</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={cityOptions}
                  value={field.value || undefined}
                  disabled={!provinceCode}
                  onValueChange={(code) => {
                    const found = cityOptions.find((c) => c.value === code);
                    field.onChange(code);
                    form.setValue(`${prefix}.cityName`, found?.name || "");
                  }}
                  placeholder={
                    provinceCode
                      ? "Select city / municipality..."
                      : "Select province first"
                  }
                  className="h-9 bg-background text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name={`${prefix}.brgyName`}
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Barangay</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="Enter barangay (e.g., Bonuan Boquig)"
                  className="h-9 bg-background text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField
          control={form.control}
          name={`${prefix}.street`}
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Street</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="House / Lot No. & Street Name"
                  className="h-9 bg-background text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name={`${prefix}.unitBuilding`}
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Unit / Floor / Building</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="Suite, Floor, or Building Name"
                  className="h-9 bg-background text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <FormField
          control={form.control}
          name={`${prefix}.zipCode`}
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">ZIP Code</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  maxLength={10}
                  placeholder="e.g., 2400"
                  className="h-9 bg-background font-mono text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <div className="sm:col-span-2">
          <FormField
            control={form.control}
            name={`${prefix}.landmark`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Landmark</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder="Nearby delivery or collection landmark"
                    className="h-9 bg-background text-xs"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />
        </div>
      </div>
    </div>
  );
}

export function Step2AddressGeotag({ form }: Step2AddressGeotagProps) {
  const billingSameAsRegistered = form.watch("billingSameAsRegistered");

  return (
    <div className="space-y-4">
      <PsgcAddressFields
        form={form}
        prefix="registeredAddress"
        title="BIR Registered Address"
      />

      {/* Geotag */}
      <div className="space-y-3 rounded-xl border bg-muted/15 p-4">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <MapPin className="h-3.5 w-3.5 text-teal-600" />
          <span>Location Pin &amp; Geotag (Optional)</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <FormField
              control={form.control}
              name="googleMapsLink"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">Google Maps Link</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder="https://maps.google.com/?q=..."
                      onChange={(e) => {
                        const val = e.target.value;
                        field.onChange(val);
                        const coords = parseCoordsFromGoogleMapsUrl(val);
                        if (coords) {
                          form.setValue("latitude", coords.latitude, {
                            shouldValidate: true,
                          });
                          form.setValue("longitude", coords.longitude, {
                            shouldValidate: true,
                          });
                        }
                      }}
                      className="h-9 bg-background text-xs"
                    />
                  </FormControl>
                  <FormDescription className="text-[11px]">
                    Pasting a Maps URL with coordinates auto-fills Lat/Lng.
                  </FormDescription>
                  <FormMessage className="text-xs" />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name="latitude"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Latitude</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder="e.g., 16.0754"
                    className="h-9 bg-background font-mono text-xs"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="longitude"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Longitude</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder="e.g., 120.3421"
                    className="h-9 bg-background font-mono text-xs"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />
        </div>
      </div>

      {/* Billing same as registered toggle */}
      <FormField
        control={form.control}
        name="billingSameAsRegistered"
        render={({ field }) => (
          <FormItem className="flex flex-row items-center gap-2.5 space-y-0 rounded-xl border bg-card p-3.5">
            <FormControl>
              <Checkbox
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
            </FormControl>
            <div className="space-y-0.5 leading-none">
              <FormLabel className="cursor-pointer text-xs font-medium">
                Billing address is the same as registered address
              </FormLabel>
              <FormDescription className="text-[11px]">
                Untick to enter a separate billing / Statement of Account
                delivery address.
              </FormDescription>
            </div>
          </FormItem>
        )}
      />

      {!billingSameAsRegistered ? (
        <PsgcAddressFields
          form={form}
          prefix="billingAddress"
          title="Separate Billing Address"
        />
      ) : null}
    </div>
  );
}
