import type { ApiError } from "./api"
import { toaster } from "./components/ui/toaster"

export const emailPattern = {
  value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i,
  message: "Invalid email address",
}

export const namePattern = {
  value: /^[A-Za-z\s\u00C0-\u017F]{1,30}$/,
  message: "Invalid name",
}

export const passwordRules = (isRequired = true) => {
  const rules: any = {
    minLength: {
      value: 8,
      message: "Password must be at least 8 characters",
    },
  }

  if (isRequired) {
    rules.required = "Password is required"
  }

  return rules
}

export const newPasswordRules = (isRequired = true) => {
  const rules: any = {
    minLength: {
      value: 12,
      message: "Password must be at least 12 characters long.",
    },
    validate: {
      hasLower: (value: string) =>
        /[a-z]/.test(value) || "Must contain one lowercase letter.",
      hasUpper: (value: string) =>
        /[A-Z]/.test(value) || "Must contain one uppercase letter.",
      hasNumber: (value: string) =>
        /[0-9]/.test(value) || "Must contain one number.",
      hasSpecial: (value: string) =>
        /[!"#$%&'()*+,-./:;<=>?@[\\\]^_`{|}~]/.test(value) ||
        "Must contain one special character.",
    },
  }

  if (isRequired) {
    rules.required = "Password is required"
  }

  return rules
}

export const confirmPasswordRules = (
  getValues: () => any,
  isRequired = true,
) => {
  const rules: any = {
    validate: (value: string) => {
      const password = getValues().password || getValues().new_password
      return value === password ? true : "The passwords do not match"
    },
  }

  if (isRequired) {
    rules.required = "Password confirmation is required"
  }

  return rules
}

export const extractErrorMessage = (err: unknown): string => {
  const errObj = err as { body?: { detail?: unknown }; message?: string }
  const detail = errObj?.body?.detail
  if (typeof detail === "string" && detail) {
    return detail
  }
  if (Array.isArray(detail) && detail.length > 0) {
    return String((detail[0] as { msg?: string })?.msg || "Validation error.")
  }
  if (detail && typeof detail === "object") {
    const obj = detail as {
      message?: string
      validation_error?: string
      rolled_back?: boolean
    }
    const base =
      obj.message || obj.validation_error || "Synchronization failed."
    return obj.rolled_back ? `${base} (Active configuration rolled back)` : base
  }
  return errObj?.message || "Something went wrong."
}

export const handleError = (err: ApiError) => {
  toaster.create({
    title: "Something went wrong!",
    description: extractErrorMessage(err),
    type: "error",
  })
}
