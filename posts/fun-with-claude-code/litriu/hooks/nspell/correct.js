import form from './util/form.js'

export default correct

// Check spelling of `value`.
function correct(value) {
  return Boolean(form(this, value))
}
