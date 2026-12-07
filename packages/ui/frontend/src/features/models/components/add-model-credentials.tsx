import { useTranslation } from "react-i18next"
import { maskedSecretPlaceholder } from "@/shared/forms/secret-placeholder"
import { KeyInput } from "@/shared/forms/shared-form"
import { placeholderText } from "./add-model-field-utils"
import { type AddFormFieldSetter, FormRow } from "./add-model-fields"
import type { AddForm } from "./add-model-form-state"

export function AddModelCredentials({ form, setForm, apiKeyId, isOAuth }: { form: AddForm; setForm: React.Dispatch<React.SetStateAction<AddForm>>; setField: AddFormFieldSetter; apiKeyId: string; isOAuth: boolean }) {
  const { t } = useTranslation()
  if (isOAuth) return null
  return <FormRow label={t("models.field.apiKey")} htmlFor={apiKeyId}>
    <KeyInput id={apiKeyId} name="api_key" value={form.apiKey} onChange={(value) => setForm((current) => ({ ...current, apiKey: value }))} placeholder={maskedSecretPlaceholder(form.apiKey, placeholderText(t("models.field.apiKeyPlaceholder")))} autoComplete="off" />
  </FormRow>
}
