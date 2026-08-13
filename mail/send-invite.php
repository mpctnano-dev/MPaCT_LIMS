<?php
declare(strict_types=1);

// The link built here points at accept-invite.html, which redeems the token
// with a POST. Mail filters fetch every link they deliver, which would consume
// a token carried by a GET before the recipient ever opened the message.

use PHPMailer\PHPMailer\PHPMailer;

const MAX_REQUEST_BYTES = 4096;

header_remove('X-Powered-By');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

function fail(int $status, string $message): never
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

require __DIR__ . '/config.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    fail(405, 'POST only');
}

$contentType = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? ''), 2)[0]));
if ($contentType !== 'application/json') {
    fail(415, 'Expected application/json');
}

$contentLength = (string) ($_SERVER['CONTENT_LENGTH'] ?? '');
if ($contentLength !== '' && (!ctype_digit($contentLength) || (int) $contentLength > MAX_REQUEST_BYTES)) {
    fail(413, 'Request body is too large');
}

$secret = inviteSharedSecret();
$presented = (string) ($_SERVER['HTTP_X_INVITE_SECRET'] ?? '');
if ($secret === '') {
    error_log('send-invite: mail/secret.txt is missing or empty');
    fail(500, 'Mailer is not configured');
}
if (!hash_equals($secret, $presented)) {
    fail(401, 'Unauthorized');
}

$rawPayload = file_get_contents('php://input', false, null, 0, MAX_REQUEST_BYTES + 1);
if ($rawPayload === false) {
    fail(400, 'Unable to read request body');
}
if (strlen($rawPayload) > MAX_REQUEST_BYTES) {
    fail(413, 'Request body is too large');
}

try {
    $payload = json_decode($rawPayload, true, 8, JSON_THROW_ON_ERROR);
} catch (JsonException) {
    fail(400, 'Expected a JSON body');
}
if (!is_array($payload)) {
    fail(400, 'Expected a JSON object');
}

$email = strtolower(trim((string) ($payload['email'] ?? '')));
$tokenHash = (string) ($payload['token_hash'] ?? '');

if ($email === '' || strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    fail(400, 'Invalid email address');
}
if (!preg_match('/^(pkce_)?[A-Za-z0-9]{20,255}$/', $tokenHash)) {
    fail(400, 'Invalid token');
}

$activationUrl = SITE_URL . 'accept-invite.html?token_hash=' . rawurlencode($tokenHash) . '&type=invite';

$templatePath = __DIR__ . '/invite-email.html';
$template = is_readable($templatePath) ? file_get_contents($templatePath) : false;
if ($template === false) {
    error_log('send-invite: invitation template is unavailable');
    fail(500, 'Mailer is not configured');
}

$body = strtr(
    $template,
    [
        '{{EMAIL}}' => htmlspecialchars($email, ENT_QUOTES, 'UTF-8'),
        '{{ACTIVATION_URL}}' => htmlspecialchars($activationUrl, ENT_QUOTES, 'UTF-8'),
    ]
);

$phpMailerPath = phpMailerSourcePath();
foreach (['Exception.php', 'PHPMailer.php', 'SMTP.php'] as $sourceFile) {
    $sourcePath = $phpMailerPath . '/' . $sourceFile;
    if (!is_readable($sourcePath)) {
        error_log('send-invite: PHPMailer source is unavailable');
        fail(500, 'Mailer is not configured');
    }
    require $sourcePath;
}

$mail = new PHPMailer(true);
try {
    $mail->isSMTP();
    $mail->Host = SMTP_HOST;
    $mail->Port = SMTP_PORT;
    $mail->SMTPAuth = false;
    $mail->SMTPSecure = '';
    $mail->CharSet = 'UTF-8';
    // Below the caller's own deadline, so an unreachable relay is reported here
    // rather than by the edge function timing out on this request.
    $mail->Timeout = 10;
    $mail->setFrom(SENDER_EMAIL, SENDER_NAME);
    $mail->addAddress($email);
    $mail->Subject = 'You are invited to MPaCT Lab Inventory';
    $mail->isHTML(true);
    $mail->Body = $body;
    $mail->AltBody = "An administrator invited $email to access MPaCT Lab Inventory.\n\n"
        . "Set your password to activate the account:\n$activationUrl\n\n"
        . "This invitation expires in 24 hours. If you were not expecting it, ignore this email.\n\n"
        . 'MPaCT Laboratory, Northern Arizona University';
    $mail->send();
} catch (Throwable $error) {
    // The relay's own wording names internal hosts, so it stays in the log.
    error_log('send-invite: ' . ($mail->ErrorInfo ?: $error->getMessage()));
    fail(502, 'Invitation email could not be sent');
}

echo json_encode(['sent' => true]);
