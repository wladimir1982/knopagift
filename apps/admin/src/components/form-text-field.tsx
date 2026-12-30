import { TextField, type TextFieldProps } from "@knopagift/ui";
import {
  useController,
  type Control,
  type FieldPath,
  type FieldPathByValue,
  type FieldValues,
} from "react-hook-form";

interface FormTextFieldProps<Values extends FieldValues> extends Omit<
  TextFieldProps,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur" | "ref"
> {
  control: Control<Values>;
  name: FieldPathByValue<Values, string | undefined>;
  /** Fields without an input here whose errors are shown with this one: checked again with it. */
  deps?: FieldPath<Values>[];
  /** Changes what is typed before the form stores and shows it. */
  parse?: (value: string) => string;
}

/** A `TextField` of a React Hook Form: the form holds its value and focuses it when it is wrong. */
export function FormTextField<Values extends FieldValues>({
  control,
  name,
  deps,
  parse = (value) => value,
  ...props
}: FormTextFieldProps<Values>) {
  const {
    field: { ref, ...field },
  } = useController({ control, name, ...(deps && { rules: { deps } }) });
  return (
    <div className="my-4">
      <TextField
        {...props}
        name={field.name}
        value={field.value ?? ""}
        onChange={(value) => field.onChange(parse(value))}
        onBlur={field.onBlur}
        ref={ref}
      />
    </div>
  );
}
