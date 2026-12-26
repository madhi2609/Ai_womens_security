import { forwardRef } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import PasswordVisibilityToggle from "./PasswordVisibilityToggle";

/** Shared secure-by-default password field with an accessible visibility toggle. */
const PasswordInput = forwardRef(function PasswordInput(
  {
    accessibilityLabel = "Password",
    containerStyle,
    inputStyle,
    label = accessibilityLabel,
    onToggleVisibility,
    toggleColor = "#7417C9",
    visible = false,
    ...textInputProps
  },
  ref
) {
  return (
    <View style={[styles.container, containerStyle]}>
      <TextInput
        {...textInputProps}
        ref={ref}
        accessibilityLabel={accessibilityLabel}
        secureTextEntry={!visible}
        style={[styles.input, inputStyle]}
      />
      <PasswordVisibilityToggle
        visible={visible}
        label={label.toLowerCase()}
        color={toggleColor}
        onPress={onToggleVisibility}
      />
    </View>
  );
});

export default PasswordInput;

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: "#DDE3EC",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    minHeight: 50,
    paddingLeft: 14,
  },
  input: {
    backgroundColor: "transparent",
    borderWidth: 0,
    color: "#16233B",
    flex: 1,
    fontSize: 15,
    minHeight: 48,
    paddingRight: 4,
    paddingVertical: 10,
  },
});
