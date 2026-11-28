"use client";

import React from "react";
import type { ThemeOptionField, ThemeOptionValue, ThemeOptions } from "@devsfleet/shared-types";
import { Field } from "../shared";
import { OptionCards } from "../option-cards";

/**
 * A theme's own settings, drawn from its declaration in shared-types — the same
 * declaration the API validates against, so every field here is one it accepts.
 */
export function ThemeOptionFields({
  fields,
  values,
  onChange,
}: {
  fields: readonly ThemeOptionField[];
  values: ThemeOptions;
  onChange: (key: string, value: ThemeOptionValue) => void;
}) {
  return (
    <div className="space-y-4">
      {fields.map((field) =>
        field.type === "boolean" ? (
          <label key={field.key} className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={values[field.key] === true} onChange={(e) => onChange(field.key, e.target.checked)} />
            <span>
              <span className="font-medium">{field.label}</span>
              {field.hint && <span className="block text-[11px] text-muted-foreground">{field.hint}</span>}
            </span>
          </label>
        ) : (
          <Field key={field.key} label={field.label} hint={field.hint}>
            <OptionCards
              label={field.label}
              value={String(values[field.key] ?? field.default)}
              onChange={(value) => onChange(field.key, value)}
              options={field.choices.map((c) => ({ value: c.value, title: c.label }))}
            />
          </Field>
        ),
      )}
    </div>
  );
}
